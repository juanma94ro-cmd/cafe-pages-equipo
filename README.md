# Cafè Pagès · App del equipo

App instalable (PWA) para sala, barra, runner y cocina. Funciona sin internet; solo fichar necesita conexión.

## Qué tiene
- Hoy: accesos rápidos y lo que toca según la hora
- Fichar: entrada y salida con ubicación (a menos de 100 m del local) y hora del servidor
- Checklists: apertura, inicio de noche y cierre por rol, en orden de recorrido
- Mi rol: noche con 3 o con 4
- Manual: alergias (5 pasos), cobro, reservas, quejas, accidentes, normas y horarios
- Alérgenos: buscador por plato o por alérgeno
- Panel del encargado (puede haber varios encargados): quién está dentro, fichajes por día, editar la hora de un fichaje, añadir los que faltan, exportar mes, altas y QR

## Poner en marcha
1. Supabase: crear proyecto y ejecutar `supabase/schema.sql` en el SQL Editor.
2. Ejecutar las últimas líneas del archivo con el correo de cada encargado.
3. En Authentication > Email Templates > Magic Link, añadir `{{ .Token }}` para que el correo traiga el código.
4. Copiar la URL y la clave `anon` en `config.js`.
5. Publicar la carpeta en GitHub Pages.
6. El encargado entra, guarda la ubicación de cada local (estando dentro) e imprime los 2 QR.

## Cambiar textos
Todo el contenido está en `data.js`. Después de cambiar algo, subir la versión en `sw.js` (`pages-v1` → `pages-v2`).
