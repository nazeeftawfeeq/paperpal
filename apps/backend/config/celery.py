import os
from celery import Celery
from celery.schedules import crontab
from celery.signals import worker_init

# Set the default Django settings module for the 'celery' program.
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

app = Celery('personal_research_assistant')

# Using a string here means the worker doesn't have to serialize
# the configuration object to child processes.
# - namespace='CELERY' means all celery-related configuration keys
#   should have a `CELERY_` prefix.
app.config_from_object('django.conf:settings', namespace='CELERY')

# Load task modules from all registered Django apps.
app.autodiscover_tasks()

# Configure periodic tasks
app.conf.beat_schedule = {
    'cleanup-expired-exports': {
        'task': 'library.tasks.cleanup_expired_exports',
        'schedule': crontab(minute=0),  # Run every hour at :00
    },
}


@app.on_after_finalize.connect
def schedule_demo_reset(sender, **_kwargs):
    """Reset the demo account's library nightly at DEMO_RESET_HOUR_UTC (-1 turns it off)."""
    from django.conf import settings

    hour = settings.DEMO_RESET_HOUR_UTC
    if 0 <= hour <= 23:
        sender.add_periodic_task(
            crontab(minute=0, hour=hour),
            sender.signature('library.tasks.reset_demo_account'),
            name='reset-demo-account',
        )


@worker_init.connect
def check_embedding_dimensions(**_kwargs):
    """Refuse to start a worker whose EMBED_DIMENSIONS can't be stored (runserver runs the same check)."""
    from django.core.exceptions import ImproperlyConfigured
    from library.checks import embedding_dimension_errors

    errors = embedding_dimension_errors()
    if errors:
        raise ImproperlyConfigured(f"{errors[0].msg} {errors[0].hint}")


@app.task(bind=True, ignore_result=True)
def debug_task(self):
    print(f'Request: {self.request!r}')
