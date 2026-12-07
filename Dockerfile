FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY lens ./lens
COPY web ./web
COPY server.py .

ENV LENS_HOST=0.0.0.0 \
    LENS_PORT=8000
EXPOSE 8000
CMD ["python", "server.py", "--no-browser"]
