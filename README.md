# Platinum

App de gestión (plano, reservaciones, contactos, recordatorios, equipo) y sitio público de Restaurant Platinum Kosher.

- `server.js`: servidor Node 22 sin dependencias (SQLite integrado).
- `src/`: fuentes de la app y del sitio. `sh tools/build.sh` genera `public/app.html` y `public/sitio.html`.
- Despliegue: Hostinger Docker Manager, «Compose desde URL» con este repo. La app descarga el código de GitHub en cada arranque: para actualizar basta con «Reiniciar» el proyecto.
- Primera cuenta: abrir `/invitacion?token=<SETUP_TOKEN>`.
- Datos: volumen `platinum-data` (`/data/platinum.db`).

Rutas: `/` app (o sitio si el host está en `SITE_HOSTS`), `/sitio`, `/reservar`, `/menu`, `/invitacion`.
