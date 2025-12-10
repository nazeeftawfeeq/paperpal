from django.core.management.base import BaseCommand
from library.models import Document, ProcessingStatus


class Command(BaseCommand):
    help = 'Find and delete orphaned documents that are not shown in the UI'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Show what would be deleted without actually deleting',
        )
        parser.add_argument(
            '--user-id',
            type=int,
            help='Only process documents for a specific user ID',
        )
        parser.add_argument(
            '--yes',
            action='store_true',
            help='Skip confirmation prompt and delete automatically',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        user_id = options.get('user_id')
        auto_yes = options['yes']

        self.stdout.write(self.style.WARNING(
            '\nFinding orphaned documents...\n'
            'Documents are hidden from UI if they are NOT in COMPLETED status.\n'
        ))

        # Find documents that are NOT completed (these won't show in the UI list view)
        queryset = Document.objects.exclude(processing_status=ProcessingStatus.COMPLETED)

        if user_id:
            queryset = queryset.filter(owner_id=user_id)
            self.stdout.write(f'Filtering by user ID: {user_id}\n')

        orphaned_docs = queryset.select_related('owner')

        if not orphaned_docs.exists():
            self.stdout.write(self.style.SUCCESS('No orphaned documents found!'))
            return

        self.stdout.write(f'\nFound {orphaned_docs.count()} orphaned document(s):\n')
        self.stdout.write('-' * 80)

        for doc in orphaned_docs:
            self.stdout.write(
                f'\nID: {doc.id}\n'
                f'Title: {doc.title}\n'
                f'Owner: {doc.owner.username} (ID: {doc.owner_id})\n'
                f'Status: {doc.processing_status}\n'
                f'Progress: {doc.processing_progress}%\n'
                f'Error: {doc.processing_error or "None"}\n'
                f'Created: {doc.created_at}\n'
                f'File: {doc.file.name if doc.file else "None"}\n'
            )
            self.stdout.write('-' * 80)

        if dry_run:
            self.stdout.write(
                self.style.WARNING(
                    f'\n[DRY RUN] Would delete {orphaned_docs.count()} document(s)'
                )
            )
        else:
            if not auto_yes:
                confirm = input(
                    f'\nAre you sure you want to delete {orphaned_docs.count()} document(s)? '
                    'This will also delete their files from storage. (yes/no): '
                )
            else:
                confirm = 'yes'

            if confirm.lower() == 'yes':
                # Delete the documents (cascade will delete related chunks, etc.)
                deleted_count, _ = orphaned_docs.delete()
                self.stdout.write(
                    self.style.SUCCESS(
                        f'\nSuccessfully deleted {deleted_count} orphaned document(s)'
                    )
                )
            else:
                self.stdout.write(self.style.WARNING('\nDeletion cancelled'))
