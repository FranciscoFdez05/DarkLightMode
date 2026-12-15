# Changelog

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y las versiones, [SemVer](https://semver.org/lang/es/).
El workflow `release.yml` usa la sección de cada versión como notas de la release.

## [0.8.0] - 2026-12-15

Primera versión pública.

### Añadido
- Modo oscuro atenuado (Dim) con un clic en el icono o con `Alt+Shift+D`, un atajo configurable.
- El modo se recuerda por sitio y se aplica al volver, sin parpadeo blanco.
- Ajuste automático del texto hasta cumplir el contraste WCAG con su fondo: 4.5:1, o 3:1 en texto grande.
- Fotos, vídeos, canvas e imágenes de fondo intactos, sin filtros ni opacidad.
- Los colores de marca conservan su tono; solo cambia la luminosidad si hace falta.
- Placa clara detrás de los logos oscuros con transparencia, que se puede desactivar.
- Adaptación del contenido que aparece después de cargar, de los shadow DOM abiertos y de los iframes del mismo origen.
- Detección de páginas que ya son oscuras: no se modifican y el icono muestra `DARK`.
- Al desactivar el modo se retira todo lo añadido, sin recargar la página.

### Problemas conocidos
- Los logos, flechas e iconos oscuros puestos como imagen de fondo en CSS pueden verse poco.
- Los iframes de otro dominio, como algunos avisos de cookies, siguen claros.
- En páginas con miles de elementos puede haber pausas breves al aplicar el modo.
- Un editor de texto enriquecido podría guardar el atributo `data-dlm` junto al contenido si el modo está activo.
