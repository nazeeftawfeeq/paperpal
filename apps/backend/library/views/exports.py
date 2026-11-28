from datetime import timedelta
import logging

from django.conf import settings
from django.core.files.storage import default_storage
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

logger = logging.getLogger(__name__)


def _absolute_url(request, url):
    """An absolute URL for a storage URL: relative ones are made absolute against this request."""
    if url and url.startswith('/'):
        return request.build_absolute_uri(url)
    return url


class ExportStatusView(APIView):
    """Check the status of a PDF export task."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, task_id):
        """Get the status of an export task."""
        from celery.result import AsyncResult

        task = AsyncResult(task_id)

        if task.state == 'PENDING':
            response = {
                'task_id': task_id,
                'status': 'pending',
                'progress': 0,
                'current_step': 'Waiting to start...'
            }
        elif task.state == 'PROCESSING' or task.state == 'STARTED':
            response = {
                'task_id': task_id,
                'status': 'processing',
                'progress': 50,
                'current_step': 'Exporting PDF with annotations...'
            }
        elif task.state == 'SUCCESS':
            result = task.result
            # Exports are stored under exports/<user_id>/. Only that user may see the
            # result (and its download URL); everyone else gets a 404 for this task ID.
            if result and result.get('success') and not str(result.get('file_path', '')).startswith(
                f'exports/{request.user.id}/'
            ):
                return Response({'detail': 'Export not found.'}, status=status.HTTP_404_NOT_FOUND)
            if result and result.get('success'):
                file_path = result.get('file_path')
                download_url = result.get('download_url')
                if file_path and getattr(settings, 'USE_R2', False) and getattr(settings, 'AWS_QUERYSTRING_AUTH', False):
                    try:
                        # Re-sign private R2 URLs so polling after the initial signature expires still works.
                        download_url = default_storage.url(file_path)
                    except Exception:
                        logger.warning("Failed to generate fresh URL for export %s", file_path)
                response = {
                    'task_id': task_id,
                    'status': 'completed',
                    'progress': 100,
                    # Local storage gives a path ("/media/..."): make it absolute, or a web
                    # app on another origin (the Vite dev server) would fetch its own page.
                    'download_url': _absolute_url(request, download_url),
                    'file_path': file_path,
                    'file_size': result.get('file_size'),
                    'filename': result.get('filename'),
                    'expires_at': result.get('expires_at'),
                    'annotation_count': result.get('annotation_count')
                }
            else:
                response = {
                    'task_id': task_id,
                    'status': 'failed',
                    'error': result.get('error', 'Unknown error')
                }
        elif task.state == 'FAILURE':
            response = {
                'task_id': task_id,
                'status': 'failed',
                # task.info holds the raw exception; don't send it to the client.
                'error': 'Export failed'
            }
        else:
            response = {
                'task_id': task_id,
                'status': task.state.lower(),
                'progress': 0
            }

        return Response(response)


class DeleteExportView(APIView):
    """Delete an export file by task ID."""

    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, task_id):
        """Delete an export file from storage."""
        from celery.result import AsyncResult

        # Get task result
        task = AsyncResult(task_id)

        if not task.ready():
            return Response(
                {'error': 'Export still in progress'},
                status=status.HTTP_400_BAD_REQUEST
            )

        result = task.result
        if not result or not result.get('success'):
            return Response(
                {'error': 'Export not found or failed'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Get file path from task result
        file_path = result.get('file_path')
        if not file_path:
            return Response(
                {'error': 'File path not found in export'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Verify this export belongs to requesting user
        user_id = str(request.user.id)
        if not file_path.startswith(f'exports/{user_id}/'):
            return Response(
                {'error': 'Unauthorized'},
                status=status.HTTP_403_FORBIDDEN
            )

        # Delete the file
        try:
            if default_storage.exists(file_path):
                default_storage.delete(file_path)
                logger.info(f"User {user_id} deleted export: {file_path}")
                return Response({'success': True})
            else:
                return Response(
                    {'error': 'File not found in storage'},
                    status=status.HTTP_404_NOT_FOUND
                )
        except Exception as e:
            logger.error(f"Failed to delete export {file_path}: {e}")
            return Response(
                {'error': 'Failed to delete file'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


class CancelExportView(APIView):
    """Cancel an in-progress export task."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, task_id):
        """Cancel an export task and delete any partial files."""
        from celery.result import AsyncResult

        # Get task result
        task = AsyncResult(task_id)

        # Check if task is still running
        if task.state in ['PENDING', 'STARTED', 'PROCESSING']:
            # Revoke the task (terminate=True kills the worker process)
            task.revoke(terminate=True)
            logger.info(f"User {request.user.id} cancelled export task: {task_id}")

            # Try to delete any partial file that might have been created
            # The file path pattern is: exports/{user_id}/{filename}
            user_id = str(request.user.id)
            try:
                # List files in user's export directory
                user_exports_path = f'exports/{user_id}'
                if default_storage.exists(user_exports_path):
                    _, files = default_storage.listdir(user_exports_path)
                    # Delete files created in the last 5 minutes (likely from this task)
                    cutoff = timezone.now() - timedelta(minutes=5)

                    for filename in files:
                        file_path = f'{user_exports_path}/{filename}'
                        try:
                            modified_time = default_storage.get_modified_time(file_path)
                            if modified_time > cutoff:
                                default_storage.delete(file_path)
                                logger.info(f"Deleted partial export file: {file_path}")
                        except Exception as e:
                            logger.warning(f"Could not delete potential partial file {file_path}: {e}")
            except Exception as e:
                logger.warning(f"Could not clean up partial files for cancelled task {task_id}: {e}")

            return Response({
                'success': True,
                'message': 'Export cancelled'
            })
        elif task.state == 'SUCCESS':
            # Task already completed, try to delete the file
            result = task.result
            if result and result.get('success'):
                file_path = result.get('file_path')
                if file_path:
                    user_id = str(request.user.id)
                    if file_path.startswith(f'exports/{user_id}/'):
                        try:
                            if default_storage.exists(file_path):
                                default_storage.delete(file_path)
                                logger.info(f"Deleted completed export after cancellation: {file_path}")
                        except Exception as e:
                            logger.error(f"Failed to delete completed export {file_path}: {e}")

            return Response({
                'success': True,
                'message': 'Export was already completed, file deleted'
            })
        else:
            return Response({
                'success': True,
                'message': f'Task already in state: {task.state}'
            })
