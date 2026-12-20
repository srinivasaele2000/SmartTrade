# SmartTrade VPS deployment

The Admin Console is at `https://admin.smarttradepro.tech/` and the Expo web app is at `https://admin.smarttradepro.tech/app/`. Nginx publishes ports 80 and 443 and proxies `/api/` to Django. Gunicorn uses three workers with a 180-second timeout.

On the VPS, copy `.env.prod.example` to `.env.prod`, restrict the file to the deployment account, and replace both secret placeholders with independently generated secrets. Keep the production database and volumes separate from development data.

For an existing deployment, update the four hostname and HTTPS settings in `.env.prod` to match the example while preserving the existing secrets. Point the domain's DNS to the VPS and allow inbound TCP ports 80 and 443. Nginx requires an existing certificate named `admin.smarttradepro.tech` under `/etc/letsencrypt/live/` before startup.

If the certificate has not been issued, stop the old listener on port 80 during a maintenance window, then obtain the initial certificate with host-installed Certbot:

```sh
mkdir -p /var/www/certbot
certbot certonly --standalone --cert-name admin.smarttradepro.tech -d admin.smarttradepro.tech
```

```sh
chmod 600 .env.prod
docker compose --env-file .env.prod -f docker-compose.prod.yml config --quiet
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.prod -f docker-compose.prod.yml ps
docker compose --env-file .env.prod -f docker-compose.prod.yml exec -T nginx nginx -t
curl --silent --show-error --head http://admin.smarttradepro.tech/
curl --fail https://admin.smarttradepro.tech/api/v1/health
```

The HTTP check should return `308` with `Location: https://admin.smarttradepro.tech/`. The HTTPS health check uses curl's default certificate validation and should return HTTP 200. Use the same Compose override files for the Nginx check as for deployment.

The API container applies migrations and collects static assets at startup. Back up PostgreSQL, `private_uploads`, `catalogue_uploads`, and any seeded assets in `media_volume` before an upgrade. Nginx sees only collected static files and the public media volume. Staff previews and private attachments are served by authorized API endpoints. Public catalogue image URLs are checked for current product visibility by Django. The `/admin/` proxy is reserved for Django routes. The React Admin console is at `/`.

HTTP requests to the domain redirect to HTTPS except for ACME challenge files. Production disables development sign-in, OTP and email simulations. Authenticated workflows require configured providers and a provisioned staff account.

Once the HTTPS stack is running, configure Certbot to renew through the shared webroot if the certificate currently uses another authenticator. Set up a deploy hook so Nginx reopens the certificates after successful renewal.

```sh
certbot reconfigure --cert-name admin.smarttradepro.tech --webroot -w /var/www/certbot
certbot renew --dry-run
```

Use `docker compose --project-directory /opt/smarttrade --env-file /opt/smarttrade/.env.prod -f /opt/smarttrade/docker-compose.prod.yml exec -T nginx nginx -s reload` in the deploy hook. If an override is in use, include it in the hook as well.

From Windows, run `.\scripts\publish-apk.ps1` to rebuild and publish the signed Android release against the HTTPS API. Existing APKs built against the IP need to be replaced.
