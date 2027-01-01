# Build stage: compile the React UI into ui/dist (no Node runtime at runtime).
FROM node:24 AS ui-builder
WORKDIR /app/ui
COPY ui/package.json ui/package-lock.json* ./
RUN npm ci
# index.html imports ../card/config-editor.js (legacy settings editor),
# so the builder needs the card sources next to ui/.
COPY card/ /app/card/
COPY ui/ ./
RUN npm run build

# Runtime stage: slim Python image, stdlib-only daemon.
FROM python:3.12-slim

# The daemon's only third-party dependency is PyYAML (config parsing);
# python:slim ships nothing, so install it explicitly.
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# Copy the daemon package and the Lovelace card.
COPY homealarm/ /app/homealarm/
COPY card/ /app/card/
COPY run.sh /app/run.sh
RUN chmod a+x /app/run.sh

# Copy the built UI assets into /app/ui/dist so the daemon serves them
# at / (with /classic as the legacy escape hatch).
COPY --from=ui-builder /app/ui/dist /app/ui/dist

WORKDIR /app
CMD [ "/app/run.sh" ]
