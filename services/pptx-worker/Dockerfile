# Runtime contains no API code, storage credentials, or test fixtures.
FROM python:3.12-slim-bookworm AS worker
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 LANG=C.UTF-8
WORKDIR /opt/pptx
COPY parser.py worker.py ./
USER 65534:65534
ENTRYPOINT ["python","-I","-B","/opt/pptx/worker.py"]

FROM worker AS acceptance
COPY tests.py ./

FROM worker AS runtime
