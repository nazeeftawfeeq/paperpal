# Setup Guide

This guide will help you set up the Personal Research Assistant application after cloning the repository.

## Prerequisites

Before you begin, ensure you have the following installed:

- **Python 3.10+** - [Download](https://www.python.org/downloads/)
- **Node.js 18+** and npm - [Download](https://nodejs.org/)
- **PostgreSQL** - [Download](https://www.postgresql.org/download/)
- **Redis** - [Download](https://redis.io/download/)
- **Tesseract OCR** - Required for PDF OCR processing
  - Windows: [Download installer](https://github.com/UB-Mannheim/tesseract/wiki)
  - macOS: `brew install tesseract`
  - Linux: `sudo apt-get install tesseract-ocr`

## Step-by-Step Setup

### 1. Clone the Repository

```bash
git clone <repository-url>
cd personal-research-assistant
```

### 2. Backend Setup

#### 2.1 Create Python Virtual Environment

```bash
cd apps/backend
python -m venv venv

# Activate virtual environment
# Windows:
venv\Scripts\activate
# macOS/Linux:
source venv/bin/activate
```

#### 2.2 Install Python Dependencies

```bash
pip install -r requirements.txt
```

#### 2.3 Configure Environment Variables

Create a `.env` file in `apps/backend/` by copying the example:

```bash
cp .env.example .env
```

Edit `.env` and configure the following required variables:

```env
# Django Settings
SECRET_KEY=your-secret-key-here
DEBUG=True
ALLOWED_HOSTS=localhost,127.0.0.1

# Database (PostgreSQL)
DATABASE_URL=postgresql://username:password@localhost:5432/research_assistant

# Redis (for Celery)
CELERY_BROKER_URL=redis://localhost:6379/0
CELERY_RESULT_BACKEND=redis://localhost:6379/0

# Cloudflare R2 Storage
AWS_ACCESS_KEY_ID=your-r2-access-key
AWS_SECRET_ACCESS_KEY=your-r2-secret-key
AWS_STORAGE_BUCKET_NAME=your-bucket-name
AWS_S3_ENDPOINT_URL=https://your-account-id.r2.cloudflarestorage.com
AWS_S3_REGION_NAME=auto

# OpenAI API (for metadata extraction and summarization)
OPENAI_API_KEY=your-openai-api-key

# OCR Configuration (optional)
ENABLE_OCR=True
OCR_STRATEGY=smart
OCR_MIN_CHARS_PER_PAGE=100
METADATA_CHARS_LIMIT=3000
SUMMARY_CHARS_LIMIT=30000

# CORS (adjust for your frontend URL)
CORS_ALLOWED_ORIGINS=http://localhost:5173
```

#### 2.4 Set Up Database

Create a PostgreSQL database:

```bash
# Using psql
createdb research_assistant

# Or using PostgreSQL CLI
psql -U postgres
CREATE DATABASE research_assistant;
\q
```

Run migrations:

```bash
python manage.py migrate
```

#### 2.5 Create Superuser (Optional)

```bash
python manage.py createsuperuser
```

### 3. Frontend Setup

#### 3.1 Install Node Dependencies

```bash
cd apps/web
npm install
```

#### 3.2 Configure Frontend Environment

Create a `.env` file in `apps/web/`:

```env
VITE_API_URL=http://localhost:8000
```

### 4. Running the Application

You need to run **three separate processes** in different terminals:

#### Terminal 1: Django Backend

```bash
cd apps/backend
# Activate virtual environment first
python manage.py runserver
```

Backend will be available at: `http://localhost:8000`

#### Terminal 2: Celery Worker

```bash
cd apps/backend
# Activate virtual environment first
celery -A config worker --loglevel=info --pool=solo
```

Note: `--pool=solo` is used for Windows compatibility. On macOS/Linux you can omit it.

#### Terminal 3: Frontend Development Server

```bash
cd apps/web
npm run dev
```

Frontend will be available at: `http://localhost:5173`

## Quick Start Scripts

You can create helper scripts to start all services:

### Windows (start.bat)

```batch
@echo off
start "Django" cmd /k "cd apps\backend && venv\Scripts\activate && python manage.py runserver"
start "Celery" cmd /k "cd apps\backend && venv\Scripts\activate && celery -A config worker --loglevel=info --pool=solo"
start "Frontend" cmd /k "cd apps\web && npm run dev"
```

### macOS/Linux (start.sh)

```bash
#!/bin/bash
cd apps/backend
source venv/bin/activate
python manage.py runserver &

celery -A config worker --loglevel=info &

cd ../web
npm run dev &

wait
```

## Verification Checklist

After setup, verify everything works:

- [ ] Redis is running (`redis-cli ping` should return `PONG`)
- [ ] PostgreSQL is running and database is created
- [ ] Django backend starts without errors at `http://localhost:8000`
- [ ] Celery worker starts and shows "ready" status
- [ ] Frontend starts at `http://localhost:5173`
- [ ] You can access the Django admin at `http://localhost:8000/admin`
- [ ] Tesseract OCR is installed (`tesseract --version` shows version)

## Common Issues

### Issue 1: Redis Connection Error

**Error:** `Error 111 connecting to localhost:6379. Connection refused.`

**Solution:** Start Redis server:
```bash
# Windows: Run redis-server.exe
# macOS: brew services start redis
# Linux: sudo systemctl start redis
```

### Issue 2: Database Connection Error

**Error:** `FATAL: database "research_assistant" does not exist`

**Solution:** Create the database:
```bash
createdb research_assistant
```

### Issue 3: Tesseract Not Found

**Error:** `TesseractNotFoundError`

**Solution:** Install Tesseract OCR and ensure it's in your PATH:
- Windows: Add Tesseract installation directory to PATH
- macOS/Linux: Reinstall with package manager

### Issue 4: Port Already in Use

**Error:** `Error: That port is already in use.`

**Solution:**
- Kill the process using the port
- Or change the port in the command (e.g., `python manage.py runserver 8001`)

### Issue 5: Celery Import Errors

**Error:** `ModuleNotFoundError` when starting Celery

**Solution:** Ensure virtual environment is activated and all dependencies are installed:
```bash
pip install -r requirements.txt
```

## Development Tools

### Django Admin

Access at: `http://localhost:8000/admin`

Use the superuser credentials you created to manage documents, users, and other models.

### API Documentation

The Django REST Framework browsable API is available at:
- `http://localhost:8000/api/documents/` - Document list and upload
- `http://localhost:8000/api/collections/` - Collection management

### Database Management

Use Django shell for database operations:
```bash
python manage.py shell
```

### Monitoring Celery Tasks

View task status in Django admin under "Celery Results" or use:
```bash
celery -A config inspect active
celery -A config inspect stats
```

## Environment-Specific Notes

### Production Deployment

For production, update these settings:

1. Set `DEBUG=False` in `.env`
2. Update `ALLOWED_HOSTS` with your domain
3. Use a production-grade web server (Gunicorn, uWSGI)
4. Use a production Redis instance
5. Enable HTTPS and update CORS settings
6. Set up proper secret management
7. Configure static file serving

### Using External Services

This application uses:
- **Neon.tech** for PostgreSQL (optional, can use local)
- **Cloudflare R2** for file storage (required)
- **OpenAI API** for AI features (required)

Make sure you have accounts and API keys for these services.

## Additional Resources

- [Django Documentation](https://docs.djangoproject.com/)
- [Celery Documentation](https://docs.celeryproject.org/)
- [React Documentation](https://react.dev/)
- [Bootstrap Documentation](https://getbootstrap.com/)

## Support

If you encounter issues not covered in this guide, please:
1. Check the application logs
2. Review the error messages carefully
3. Ensure all prerequisites are properly installed
4. Verify environment variables are correctly set

## Next Steps

After successful setup:
1. Upload a test PDF document through the UI
2. Monitor the Celery logs to see processing stages
3. Check the document details panel for extracted metadata and summary
4. Explore the library features and collection management

Happy researching!
