FROM postgres:18-alpine

RUN apk upgrade --no-cache \
    && apk add --no-cache su-exec \
    && test "$(grep -c 'exec gosu postgres ' /usr/local/bin/docker-entrypoint.sh)" = 1 \
    && sed -i 's/exec gosu postgres /exec su-exec postgres /' /usr/local/bin/docker-entrypoint.sh \
    && ! grep -q gosu /usr/local/bin/docker-entrypoint.sh \
    && rm -f /usr/local/bin/gosu \
    && test "$(su-exec postgres id -u)" = "$(id -u postgres)" \
    && test "$(su-exec postgres id -g)" = "$(id -g postgres)"
