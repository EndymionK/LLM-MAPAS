# Senderos Garmin

Archivo público de tus actividades de senderismo de Garmin Connect. La app muestra tus caminatas en un mapa, resume sus datos principales y permite exportar el recorrido como GPX.

## Cómo funciona

- `src/main.jsx`: lista, búsqueda, mapa de Leaflet, detalles y exportación GPX.
- `api/garmin/`: funciones serverless para consultar caminatas y recuperar trazados.
- `lib/garmin.js`: autenticación Garmin Personal API y decodificación de archivos FIT.
- `GARMIN_PERSONAL_API_KEY` se usa solo en el servidor para obtener un token temporal. Nunca se envía al navegador.
- Las funciones de Garmin son públicas y no requieren una contraseña de la app.

Al seleccionar una caminata, el servidor descarga su archivo de actividad, extrae el FIT y devuelve los puntos GPS. La app genera el GPX localmente a partir de esos puntos. Las actividades sin datos GPS no se pueden dibujar ni exportar como GPX.

La app consulta Garmin al abrir/actualizar la lista; no mantiene una base de datos propia. Carga hasta 100 actividades de senderismo por página. Garmin puede cambiar sus endpoints o limitar las solicitudes.

## Configurar credenciales

1. Crea una Personal API Key en [Garmin Connect Personal API](https://connect.garmin.com/app/settings/personalApiToken). Garmin la muestra una sola vez: guárdala en un gestor de contraseñas.
2. En Vercel, abre **Project → Settings → Environment Variables** y agrega `GARMIN_PERSONAL_API_KEY` con la clave personal de Garmin.
3. Selecciona los entornos que uses (**Production**, **Preview** y/o **Development**) y vuelve a desplegar después de guardar los cambios.

**No** uses el prefijo `VITE_` para la clave, no la pongas en `src/`, no la escribas en `index.html` y no la compartas en el chat. La clave personal permite consultar tus datos y debe permanecer en funciones serverless.

Para desarrollo local, copia `.env.example` como `.env.local` y reemplaza la clave. `npm run dev` sirve la interfaz y las funciones API de Garmin desde el servidor local de Vite; la clave permanece en el servidor y no se incluye en el bundle del navegador. También puedes usar Vercel CLI si está configurado en tu equipo:

```powershell
npm install
npm run dev
```

`.env.local` está excluido de Git. No subas nunca credenciales reales al repositorio.

## Aviso de privacidad

Las funciones `/api/garmin/activities` y `/api/garmin/track` no tienen autenticación: cualquier persona que pueda acceder al despliegue puede consultar las caminatas y sus coordenadas GPS. Activa Vercel Deployment Protection si después quieres restringirlas.

## Desarrollo y despliegue

```powershell
npm run dev
npm run build
```

En Vercel usa `npm run build` como Build Command y `dist` como Output Directory. Las rutas `/api/garmin/*` deben desplegarse como funciones Node.js.

La API Garmin personal expone datos de actividades y archivos de actividad; el backend convierte el FIT a puntos de mapa. Esto evita depender de una descarga GPX de cursos/rutas guardados, que es distinta de las caminatas registradas.
