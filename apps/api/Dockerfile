FROM node:20-alpine AS build
WORKDIR /app

COPY package*.json ./
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api

# Remove desktop workspace reference (not needed for API build)
RUN node -e "const p=require('./package.json'); p.workspaces=p.workspaces.filter(w=>!w.includes('desktop')); require('fs').writeFileSync('package.json',JSON.stringify(p,null,2))"

RUN npm install
RUN npm run build:packages && npm run build:api

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/package.json ./
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/api/package.json ./apps/api/package.json

# Remove desktop workspace reference for runtime too
RUN node -e "const p=require('./package.json'); p.workspaces=p.workspaces.filter(w=>!w.includes('desktop')); require('fs').writeFileSync('package.json',JSON.stringify(p,null,2))"

RUN npm install --omit=dev

COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/schema/dist ./packages/schema/dist
COPY --from=build /app/packages/core/dist ./packages/core/dist

EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
