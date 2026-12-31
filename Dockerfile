# Stage 1: Build the React UI bundle
FROM node:24-alpine AS ui-builder
WORKDIR /ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci --omit dev 2>/dev/null || npm ci
COPY ui/ .
RUN npm run build

# Stage 2: Runtime image with built UI
FROM python:3.12-slim

# The daemon's only third-party dependency is PyYAML (config parsing);
# python:slim ships nothing, so install it explicitly.
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# The daemon package and the Lovelace card both ship in the image: the
# daemon serves the card read-only at /card/ (with CORS), and run.sh also
# publishes it into HA's www folder when that folder is mounted.
COPY homealarm/ /app/homealarm/
COPY card/ /app/card/
COPY run.sh /app/run.sh
RUN chmod a+x /app/run.sh

# Copy the built React UI bundle into the image
COPY --from=ui-builder /ui/dist /app/ui/dist

WORKDIR /app
CMD [ "/app/run.sh" ]
