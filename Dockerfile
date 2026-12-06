FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOST=0.0.0.0 PORT=8000 CAB_DB=/data/cab_booking.sqlite COOKIE_SECURE=1
WORKDIR /app
COPY server.py schema.sql ./
COPY static ./static
RUN useradd --create-home --uid 10001 appuser && mkdir -p /data && chown appuser:appuser /data
EXPOSE 8000
CMD ["sh", "-c", "mkdir -p /data && chown appuser:appuser /data && exec su -s /bin/sh appuser -c \"exec python server.py\""]
