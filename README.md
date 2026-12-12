# Reto 30 días

App para dos amigos que hacen un reto de 30 días: hábitos con métricas, rachas, ver si el otro cumple, chat con fotos y vídeos, toques con notificación, recordatorio cada noche e informes con Claude.

Es una **app web instalable (PWA)**: se instala desde el navegador, sale con su icono en la pantalla de inicio y recibe notificaciones en **iPhone y Android**. **Todo es gratis**, sin tarjeta:

| Pieza | Servicio gratis | Para qué |
|---|---|---|
| Base de datos, cuentas, fotos y vídeos, tiempo real | **Supabase** (plan Free) | Guarda todo y lo sincroniza entre los dos móviles |
| Envío de notificaciones | **Supabase Edge Functions** | Manda los avisos |
| Web de la app | **GitHub Pages** | La sirve en `https://TU-USUARIO.github.io/reto30/` |

Tiempo para montarlo: unos 30–40 minutos, una sola vez. Lo hace **uno de los dos**; el otro solo instala la app.

---

## 1. Crear el proyecto en Supabase

1. Entra en **supabase.com** → *Start your project* → regístrate con GitHub.
2. *New project*: nombre `reto30`, pon una contraseña (guárdala) y región **Europe (Frankfurt o Paris)**. Plan **Free**.
3. Espera a que termine de crearse (1–2 min).

## 2. Crear la base de datos

1. Menú izquierdo → **SQL Editor** → *New query*.
2. Abre el archivo `supabase/schema.sql`, copia **todo**, pégalo y pulsa **Run**.
3. Debe decir *Success*.

## 3. Quitar la confirmación por email

**Authentication** → **Sign In / Providers** → **Email** → desactiva **Confirm email** → *Save*.
(Así os registráis en la app y entráis directamente.)

## 4. Conectar la app con Supabase

1. **Project Settings** (engranaje) → **API** (o *API Keys*).
2. Copia la **Project URL** y la clave **anon public** (o *publishable*).
3. Abre `docs/config.js` y pégalas en `SUPABASE_URL` y `SUPABASE_ANON_KEY`.
   La `VAPID_PUBLIC_KEY` ya viene puesta.

> Estas dos claves son públicas por diseño: la seguridad la ponen las reglas del paso 2. Pueden ir en GitHub sin problema.

## 5. Guardar los secretos de las notificaciones

Abre `CLAVES-SECRETAS-NO-SUBIR.txt` (**no lo subas a GitHub**).

En Supabase → **Edge Functions** → **Secrets** añade estos 4 (nombre y valor):

- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT` → `mailto:` + tu email (ej. `mailto:yo@gmail.com`)
- `CRON_SECRET`

## 6. Crear las dos funciones de notificaciones

En Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**:

1. Nombre **`notify`** → borra lo que haya y pega el contenido de `supabase/functions/notify/index.ts` → **Deploy**.
2. Otra vez *Deploy a new function* → nombre **`remind`** → pega `supabase/functions/remind/index.ts` → **Deploy**.
   Luego entra en `remind` → **Details/Settings** → desactiva **Enforce JWT Verification** → guardar.

## 7. Recordatorio de cada noche

1. Abre `supabase/cron.sql`.
2. Cambia `TU-PROYECTO` por el id de tu proyecto (lo que va antes de `.supabase.co` en tu URL) y `TU_SECRETO` por el `CRON_SECRET`.
3. Pégalo en **SQL Editor** → **Run**.

Cada día a las 21:00 (22:00 en verano), a quien no haya completado sus hábitos le llega *"Día 12: te faltan 2 · Leer, Correr"*, y al otro *"Diego aún no ha cerrado el día, dale un toque"*.

## 8. Publicar la app en GitHub Pages

1. En **github.com** → *New repository* → nombre `reto30` → **Public** → *Create*.
2. *uploading an existing file* → arrastra **todo el contenido de esta carpeta menos `CLAVES-SECRETAS-NO-SUBIR.txt`** → *Commit changes*.
3. Repositorio → **Settings** → **Pages** → *Source: Deploy from a branch* → Branch **main**, carpeta **/docs** → *Save*.
4. En 1–2 minutos estará en `https://TU-USUARIO.github.io/reto30/`.

## 9. Instalarla en el móvil

**iPhone (Safari, iOS 16.4 o más nuevo):**
1. Abre el enlace en **Safari**.
2. Botón **Compartir** → **Añadir a pantalla de inicio**.
3. Abre la app **desde el icono** (no desde Safari) → crea tu cuenta.
4. **Ajustes → Activar notificaciones** → Permitir. Pulsa *Probar* para comprobarlo.

**Android (Chrome):**
1. Abre el enlace en **Chrome** → menú ⋮ → **Instalar app** (o *Añadir a pantalla de inicio*).
2. Ábrela → crea tu cuenta → **Activar notificaciones**.

## 10. Empezar el reto

1. Uno crea el reto (**Crear el reto**, con fecha de inicio y 30 días) y le sale un **código** de 6 letras.
2. El otro elige **Unirme con un código** y lo escribe.
3. Cada uno añade sus hábitos en **Ajustes**: hecho/no hecho, o con meta diaria (30 min, 5 km, 20 páginas…).

## 11. Actualizaciones (12 de diciembre)

Para que funcionen las **reacciones con emoji**, el **mural de logros** y la **semana** (días y hora de cada hábito, y el planificador con ladrillos), pega entero el archivo `supabase/PENDIENTE_pegar_en_supabase.sql` en **SQL Editor** → *New query* → **Run**. Se puede ejecutar más de una vez. Junta estos tres:

1. `supabase/migrations/20261212170000_reactions.sql`
2. `supabase/migrations/20261212180000_mural.sql`
3. `supabase/migrations/20261212190000_semana.sql`

Después vuelve a publicar las dos funciones (Edge Functions → la función → pega su `index.ts` → Deploy):

- **`notify`** (`supabase/functions/notify/index.ts`): avisa de los logros y los GIFs.
- **`remind`** (`supabase/functions/remind/index.ts`): los hábitos creados antes de empezar cuentan desde el día 1 aunque se adelante la fecha, y solo avisa de los hábitos que tocan ese día de la semana.

El buscador de GIFs del chat ya lleva su clave gratis de GIPHY (`GIPHY_API_KEY` en `docs/config.js`, tope de 100 búsquedas por hora, sin coste).

---

## Qué hace la app

- **Hoy:** marcas hábitos, sumas minutos/km/páginas con + y −, anotas cómo ha ido el día y subes pruebas (foto o vídeo). Puedes rellenar días anteriores con ‹.
- **Semana:** tu semana en ladrillos. Arrastras cada hábito a su día y su hora, y añades lo demás (clases, trabajo…) tocando un hueco o con *+ Otra cosa*. En el móvil, para mover un ladrillo ya puesto, mantenlo pulsado y arrástralo. Para cambiar cuánto dura, estira o encoge la rayita de abajo del ladrillo. Al tocarlo puedes **duplicarlo** (por ejemplo, mañana y tarde) o **partirlo en dos**. También puedes ver la semana de tu compañero.
- **Hábitos con días por semana y hora:** al crear un hábito eliges cuántos días a la semana lo quieres hacer (todos, o por ejemplo gym 5 días) y, si quieres, la hora. No hace falta decir qué días: un día sin hacerlo no rompe la racha mientras aún te queden días esa semana para llegar a la meta.
- **Compañero:** sus hábitos de hoy, la lista de todos sus hábitos, lo que se saltó ayer y botones para **darle un toque** (le llega una notificación).
- **Mural:** un tablón de corcho donde colgáis vuestros logros como polaroids, del día 1 al último. Tocas una foto y se ve en grande.
- **Chat:** mensajes, fotos, vídeos, GIFs y reacciones con emoji. Al completar el día entero sale un aviso automático *"🔥 Enric ha completado el día"*.
- **Progreso:** días perfectos, % de cumplimiento, mejor racha, mapa de los 30 días y gráficas de cada métrica.
- **Informes con Claude (gratis):** *Copiar datos* → lo pegas en Claude (app o claude.ai) → copias la respuesta y la guardas. Quedan todos guardados para ver cómo mejoráis.
- Número de mensajes sin leer en el icono de la app.

## Límites del plan gratis

- Supabase Free: 500 MB de base de datos y **1 GB de fotos/vídeos** (la app comprime las fotos; los vídeos, mejor cortos). Máximo 50 MB por archivo.
- Si el proyecto pasa **7 días sin usarse**, Supabase lo pausa. Mientras hagáis el reto no pasa; si ocurre, se reactiva con un clic en el panel.
- En iPhone las notificaciones solo funcionan con la app **añadida a la pantalla de inicio**.

## Si algo falla

- **"Falta configurar"** → no has rellenado `docs/config.js`.
- **No llegan notificaciones** → revisa los 4 secretos (paso 5) y que la función se llame exactamente `notify`. En *Edge Functions → notify → Logs* verás los errores.
- **No veo los cambios de la app tras actualizar GitHub** → cierra la app del todo y vuelve a abrirla.
