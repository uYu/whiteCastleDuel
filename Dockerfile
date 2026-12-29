ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE}
WORKDIR /app
COPY package.json server.js ./
# A release extracted with umask 077 can contain private subdirectories.
# The runtime user must be able to traverse them even in a read-only image.
COPY --chown=1000:1000 web/ ./web/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD ["/usr/local/bin/node", "-e", "Promise.all(['/', '/art/act.jpg'].map(async p => { const r = await fetch('http://127.0.0.1:8080'+p); if (!r.ok || (p !== '/' && r.headers.get('content-type') !== 'image/jpeg') || !(await r.arrayBuffer()).byteLength) throw Error(p) })).catch(() => process.exit(1))"]
CMD ["/usr/local/bin/node", "server.js"]
