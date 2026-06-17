FROM python:3.12-slim

# Safer defaults for logging + unicode; force headless behavior
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONIOENCODING=utf-8 \
    LANG=C.UTF-8 \
    HEADLESS=1

WORKDIR /app

# Python deps first for better layer caching. This fork is headless (CLI + Web
# GUI), so no GTK / GObject / Tk system libraries are required anymore.
COPY requirements.txt /app/requirements.txt
RUN pip install --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

COPY . /app

# Run as a non-root user
RUN useradd -u 1000 -m appuser && chown -R appuser:appuser /app
USER appuser

# Default entry (compose can override)
CMD ["python", "main.py", "--cli", "-vv"]
