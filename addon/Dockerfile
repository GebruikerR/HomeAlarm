FROM python:3.12-slim

# The daemon package and the Lovelace card both ship in the image: the
# daemon serves the card read-only at /card/ (with CORS), and run.sh also
# publishes it into HA's www folder when that folder is mounted.
COPY homealarm/ /app/homealarm/
COPY card/ /app/card/
COPY addon/run.sh /app/run.sh
RUN chmod a+x /app/run.sh

WORKDIR /app
CMD [ "/app/run.sh" ]