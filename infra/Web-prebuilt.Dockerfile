FROM nginx:stable-alpine
COPY infra/web-nginx.conf /etc/nginx/conf.d/default.conf
COPY dist/web /usr/share/nginx/html
