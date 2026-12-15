[🇪🇸 Español](README.md) | [🇬🇧 English](README.en.md)

<p align="center">
  <img src="extension/icons/icon128Active.png" alt="DarkLightMode" width="128">
</p>

<h1 align="center">DarkLightMode</h1>

<p align="center">
  <a href="https://github.com/FranciscoFdez05/DarkLightMode/releases/latest"><img src="https://img.shields.io/github/v/release/FranciscoFdez05/DarkLightMode?label=versi%C3%B3n" alt="Versión"></a>
  <img src="https://img.shields.io/badge/JavaScript-sin%20dependencias-F7DF1E" alt="JavaScript sin dependencias">
  <img src="https://img.shields.io/badge/Manifest-V3-0F766E" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chromium-116%2B-4285F4" alt="Chromium 116 o superior">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Licencia-MIT-blue" alt="Licencia MIT"></a>
</p>

---

Extensión para navegadores Chromium que aplica a cualquier web un modo oscuro atenuado, como el tema Dim de Twitter/X, con un solo clic. No invierte la página: recalcula cada color, deja las fotos como están y comprueba que el texto se lea.

<p align="center">
  <img src="docs/images/demo.png" alt="La misma página de Wikipedia sin la extensión y con ella" width="720">
</p>

<p align="center"><sub>Captura del artículo «Luna» de Wikipedia, CC BY-SA 4.0.</sub></p>

## ✨ Características ✨

- **Un clic por sitio**: activa o desactiva el modo en el sitio actual y lo recuerda para la próxima visita.
- **Sin parpadeo blanco**: en los sitios activados, el fondo oscuro se aplica antes del primer pintado.
- **Texto legible**: cada color de texto se ajusta hasta cumplir el contraste WCAG con su fondo (4.5:1, o 3:1 en texto grande).
- **Imágenes intactas**: no se aplican filtros ni opacidad a fotos, vídeos, canvas, mapas ni imágenes de fondo.
- **Colores de marca**: los botones y colores vivos conservan su tono; solo cambia la luminosidad si hace falta.
- **Páginas dinámicas**: adapta el contenido nuevo, los shadow DOM abiertos y los iframes del mismo origen.
- **Respeta el modo oscuro propio**: si la página ya es oscura, no la toca y lo indica con `DARK`.
- **Reversible**: al desactivarlo se retira todo lo añadido, sin recargar.

## 🖥 Requisitos

| Para | Necesitas |
|---|---|
| **Usarla** | Un navegador basado en Chromium 116 o superior (Chrome, Edge, Brave...) |
| **Ejecutar los tests o regenerar los iconos** | Node.js 22.2 o superior, sin instalar paquetes |

## 📦 Guía de instalación ⚙

1. Descarga [**DarkLightMode.zip**](https://github.com/FranciscoFdez05/DarkLightMode/releases/latest/download/DarkLightMode.zip) y descomprímelo en una carpeta que no vayas a borrar: el navegador carga la extensión desde ahí.
2. Abre `chrome://extensions` y activa el **Modo de desarrollador**.
3. Pulsa **Cargar descomprimida** y elige la carpeta `DarkLightMode`, la que contiene `manifest.json`.
4. Opcional: fija el icono en la barra del navegador.

### Actualizar

Descarga el ZIP nuevo, sustituye el contenido de la misma carpeta y pulsa el botón de recargar de la extensión en `chrome://extensions`. Si no cambias la carpeta de sitio, se conservan los sitios activados. Los cambios de cada versión están en el [CHANGELOG](CHANGELOG.md).

### Desde el código fuente

```bash
git clone https://github.com/FranciscoFdez05/DarkLightMode.git
```

Sigue los mismos pasos, pero elige la carpeta `extension` del repositorio.

## 📋 Guía de uso 🕹

1. Abre una web y pulsa el icono de DarkLightMode, o usa `Alt+Shift+D`.
2. Vuelve a pulsar para dejar la página como estaba.

El atajo se cambia en `chrome://extensions/shortcuts`.

| Badge | Significado |
|---|---|
| `ON` | El modo oscuro está activo en esta pestaña |
| `DARK` | El sitio está activado, pero la página ya es oscura y no se modifica |
| Sin texto | El modo está desactivado |

### Personalización

La paleta y los ajustes están al principio de [`extension/content.js`](extension/content.js), en los objetos `palette` y `config`. Por ejemplo, `enableLogoBacking: false` desactiva la placa clara detrás de los logos oscuros. Después de editar, recarga la extensión en `chrome://extensions`.

### Limitaciones conocidas

- **Logos oscuros con fondo transparente**: se les añade una placa clara, pero solo si el navegador permite leer la imagen. Los de otro dominio sin CORS y los puestos como imagen de fondo en CSS pueden verse poco. Lo mismo ocurre con las flechas y los iconos dibujados como imagen de fondo.
- **Canvas y WebGL**: su contenido no se modifica. Un gráfico con texto oscuro sobre canvas transparente puede leerse mal.
- **Páginas que reescriben sus estilos continuamente**: pueden mostrar colores originales por un instante y consumir más CPU.
- **Páginas muy grandes**: con miles de elementos, la primera aplicación puede provocar pausas breves, de alrededor de una décima de segundo.
- **Texto sobre imágenes**: conserva su color original, porque no se puede calcular su contraste con la foto.
- **Iframes de otro dominio**: no se modifican. Algunos avisos de cookies, anuncios y reproductores siguen claros.
- **Shadow DOM cerrados**: la extensión no los adapta.
- **Opacidad**: el contraste no tiene en cuenta la propiedad CSS `opacity`.
- **Editores de texto enriquecido**: mientras el modo está activo, los elementos llevan un atributo `data-dlm` que un editor podría guardar junto al contenido.
- **Páginas internas**: no funciona en `chrome://` ni en la tienda de extensiones.

## 🤝 Contribuciones 🤝

1. Haz un fork del repositorio.
2. Crea una rama: `git checkout -b feature/nueva-funcionalidad`.
3. Comprueba que los tests pasan:

   ```bash
   node --test tests/colorUtils.test.js
   ```

4. Si cambias el diseño de los iconos, regenéralos con `node tools/generateIcons.js`.
5. Haz commit y abre un Pull Request.

## 📜 Licencia

Este proyecto está bajo la licencia MIT. Consulta el archivo [LICENSE](LICENSE).

---

Developed with ❤ by [Francisco](https://github.com/FranciscoFdez05)
