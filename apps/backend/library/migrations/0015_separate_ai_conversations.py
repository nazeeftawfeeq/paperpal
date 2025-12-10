# Generated manually to separate AI conversations from human chat

from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


def clear_all_chat_messages(apps, schema_editor):
    """Delete all existing chat messages as part of the fresh start"""
    ChatMessage = apps.get_model('library', 'ChatMessage')
    ChatMessage.objects.all().delete()


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('library', '0014_chatmessage'),
    ]

    operations = [
        # Step 1: Clear all existing chat messages (fresh start as agreed with user)
        migrations.RunPython(clear_all_chat_messages, reverse_code=migrations.RunPython.noop),

        # Step 2: Remove AI-related fields from ChatMessage
        migrations.RemoveField(
            model_name='chatmessage',
            name='is_ai_response',
        ),
        migrations.RemoveField(
            model_name='chatmessage',
            name='ai_model',
        ),
        migrations.RemoveField(
            model_name='chatmessage',
            name='token_count',
        ),

        # Step 3: Make user field non-nullable (now that all AI messages are deleted)
        migrations.AlterField(
            model_name='chatmessage',
            name='user',
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name='chat_messages',
                to=settings.AUTH_USER_MODEL
            ),
        ),

        # Step 4: Update ChatMessage indexes (remove is_ai_response index)
        migrations.AlterModelOptions(
            name='chatmessage',
            options={'ordering': ['created_at']},
        ),
        migrations.RemoveIndex(
            model_name='chatmessage',
            name='library_cha_documen_691b5f_idx',  # The is_ai_response index
        ),

        # Step 5: Create AIConversation model
        migrations.CreateModel(
            name='AIConversation',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('user_question', models.TextField(help_text='The question asked by the user')),
                ('ai_response', models.TextField(help_text="The AI's response to the question")),
                ('page_reference', models.IntegerField(blank=True, help_text='Optional page number reference (1-based)', null=True)),
                ('cited_text', models.TextField(blank=True, help_text='Text quoted from the document')),
                ('ai_model', models.CharField(default='gpt-4o-mini', help_text="AI model used (e.g., 'gpt-4o-mini')", max_length=50)),
                ('token_count', models.IntegerField(blank=True, help_text='Token count for cost tracking', null=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('document', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='ai_conversations', to='library.document')),
                ('user', models.ForeignKey(help_text='User who asked the question', on_delete=django.db.models.deletion.CASCADE, related_name='ai_conversations', to=settings.AUTH_USER_MODEL)),
            ],
            options={
                'ordering': ['-created_at'],
            },
        ),

        # Step 6: Add indexes for AIConversation
        migrations.AddIndex(
            model_name='aiconversation',
            index=models.Index(fields=['document', 'user', 'created_at'], name='library_aic_documen_user_created_idx'),
        ),
        migrations.AddIndex(
            model_name='aiconversation',
            index=models.Index(fields=['user', 'created_at'], name='library_aic_user_created_idx'),
        ),
    ]
