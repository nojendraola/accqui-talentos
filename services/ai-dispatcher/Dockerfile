# accqui-ai-dispatcher — private Cloud Run courier.
#
# Same pinned digest as the AI worker (node:22-alpine, v22.23.2), resolved from
# a real `docker pull` rather than invented. Non-root.
FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32
WORKDIR /app
ENV NODE_ENV=production

COPY services/ai-dispatcher/package.json ./package.json
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force

COPY services/ai-dispatcher/src ./src

# No Supabase client, no Vertex client. Nothing here can reach evidence or a model.
USER node
EXPOSE 8080
CMD ["node", "src/index.js"]
