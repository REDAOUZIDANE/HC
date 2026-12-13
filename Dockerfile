# EquiLigne — image for a hosted server (Render, see render.yaml; or any Docker host).
# The plant data is NOT in the image: it lives on the persistent disk (EQUILIGNE_INSTANCE) and is
# brought in with Import > "Sauvegarde complète" > "Restaurer une sauvegarde".

# ---------------------------------------------------------------- interface (React build)
FROM node:22-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------- server (Flask + waitress)
FROM python:3.14-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    EQUILIGNE_HOST=0.0.0.0 \
    PORT=10000 \
    EQUILIGNE_INSTANCE=/var/data \
    EQUILIGNE_DATA_DIR=/var/data/equinox \
    EQUILIGNE_REFERENTIEL_DIR=/var/data/referentiel
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install -r requirements.txt
COPY backend/ ./
COPY --from=frontend /app/frontend/dist /app/frontend/dist
RUN mkdir -p /var/data
EXPOSE 10000
CMD ["python", "app.py"]
