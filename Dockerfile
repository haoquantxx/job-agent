FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY supabase ./supabase
ENV HOST=0.0.0.0 PORT=8790
EXPOSE 8790
CMD ["node", "src/server.js"]
