FROM python:3.12-slim

COPY homealarm/ /app/homealarm/
COPY addon/run.sh /app/run.sh
RUN chmod a+x /app/run.sh

WORKDIR /app
CMD [ "/app/run.sh" ]