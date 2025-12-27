FROM python:latest

# Safer defaults for logging + unicode; force headless behavior
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONIOENCODING=utf-8 \
    LANG=C.UTF-8 \
    HEADLESS=1

# Install minimal system deps.
# - python3-tk: imported by gui module at import-time (even in headless)
# - ca-certificates: TLS for aiohttp
#RUN apt-get update && apt-get install -y --no-install-recommends \
#      python3-tk \
#      ca-certificates \
#    && rm -rf /var/lib/apt/lists/*


RUN apt-get update && apt-get upgrade -y
RUN apt-get install -y libgirepository1.0-dev \
    python3-gi gobject-introspection gir1.2-gtk-3.0 gir1.2-ayatanaappindicator3-0.1

WORKDIR /app
COPY . /app

## Python deps (keep it explicit; adjust if you already have requirements.txt)
# If you DO have requirements.txt, it will be installed too.
#RUN python -m pip install --upgrade pip && \
#    pip install --no-cache-dir \
#      aiohttp \
#      yarl \
#      pillow \
#      truststore && \
#    if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi

RUN pip install --upgrade pip
RUN pip install --no-cache-dir -r requirements.txt

# Non-root (optional)
RUN useradd -u 1000 -m appuser && chown -R appuser:appuser /app
USER appuser

# Default entry (compose can override)
CMD ["python", "main.py", "--cli", "-vv"]
