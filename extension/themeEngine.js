// Motor de tema dinamico: lee los colores calculados de la pagina, los remapea a
// la paleta y los aplica con una hoja de estilos generada.
//
// Cada elemento modificado lleva un atributo con fichas ("x3 x17"). Cada ficha
// es una regla de la hoja generada, compartida por todos los elementos que
// necesitan esa misma declaracion. Asi no se escriben estilos inline.
//
// El ciclo de un lote es: quitar las fichas, leer los colores originales,
// calcular y volver a poner fichas. Todo ocurre de forma sincrona, de modo que
// el navegador nunca llega a pintar el estado intermedio.
"use strict";

(() => {
  const rootAttribute = "data-dark-light-mode";
  const tokenAttribute = "data-dlm";
  // Fichas especiales que anulan las transiciones durante la lectura. Sin ellas
  // getComputedStyle devolveria valores a medio animar.
  const readToken = "r";
  const readAllToken = "ra";

  const ignoredTags = new Set(["script", "style", "link", "meta", "title", "head", "noscript", "template", "br", "wbr"]);
  const mediaTags = new Set(["img", "picture", "video", "audio", "canvas", "embed", "object", "iframe", "frame"]);
  const iconContainerTags = new Set(["a", "button", "li", "input", "select", "summary", "span", "i", "label"]);
  const fieldSelector = "input, textarea, select";
  const nativeWidgetSelector =
    'input[type="checkbox"], input[type="radio"], input[type="range"], input[type="color"], input[type="file"], input[type="image"]';
  const interactiveSelector = 'a, button, summary, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"]';
  const interfaceSelector =
    `${interactiveSelector}, header, nav, footer, input, select, textarea, ` +
    '[role="navigation"], [role="banner"], [role="toolbar"], [role="menu"], [role="menubar"], [role="tablist"]';
  const popoverSelector = 'dialog, [popover], [role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"]';
  const accentSelector = 'button, a, [role="button"], input[type="submit"]';
  const shapeSelector = "path, circle, ellipse, rect, polygon, polyline, line, text, use";
  const observedAttributes = [
    "class", "style", "hidden", "open", "disabled", "aria-expanded", "aria-selected",
    "aria-current", "aria-checked", "aria-pressed", "data-state", "data-theme"
  ];
  const colorFunctionPattern = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/g;
  const borderSides = ["top", "right", "bottom", "left"];

  const white = { r: 255, g: 255, b: 255, a: 1 };
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const transparent = { r: 0, g: 0, b: 0, a: 0 };
  // Luminancia en la que el blanco y el negro contrastan por igual: separa los
  // fondos que piden texto claro de los que piden texto oscuro.
  const middleLuminance = 0.179;

  function isSameColor(first, second) {
    return (
      Boolean(first && second) &&
      Math.round(first.r) === Math.round(second.r) &&
      Math.round(first.g) === Math.round(second.g) &&
      Math.round(first.b) === Math.round(second.b) &&
      Math.abs(first.a - second.a) < 0.005
    );
  }

  // Padre en el arbol aplanado: atraviesa slots y shadow roots, igual que la herencia CSS.
  function getFlatParent(element) {
    return element.assignedSlot ?? element.parentElement ?? element.getRootNode().host ?? null;
  }

  function isPageRoot(element) {
    return element === document.documentElement || element === document.body;
  }

  function countDescendants(element) {
    return element.getElementsByTagName("*").length;
  }

  function getOutermostSvg(svg) {
    return svg.ownerSVGElement ? getOutermostSvg(svg.ownerSVGElement) : svg;
  }

  // Resume los atributos y estilos inline que pueden cambiar los colores. Las
  // animaciones que reescriben transform en cada fotograma no la alteran.
  function getSignature(element) {
    const { style } = element;
    const inlineValues = style
      ? [
          style.color, style.background, style.borderColor, style.outlineColor, style.fill, style.stroke,
          style.position, style.display,
          ...[...style].filter((name) => name.startsWith("--")).map((name) => style.getPropertyValue(name))
        ]
      : [];
    const attributeValues = observedAttributes
      .filter((name) => name !== "style")
      .map((name) => element.getAttribute(name));
    return [...attributeValues, ...inlineValues].join("|");
  }

  // palette: colores en hexadecimal. config: umbrales y opciones de content.js.
  // onNativeDark: se llama si, con la pagina ya analizada, resulta ser oscura.
  function createThemeEngine({ palette, config, colorUtils, onNativeDark }) {
    const {
      parseColor, toCssColor, rgbToHsl, hslToRgb, relativeLuminance,
      minimumContrast, blendOver, colorfulness, adjustLightnessForContrast
    } = colorUtils;

    const paletteColors = Object.fromEntries(
      Object.entries(palette).map(([name, value]) => [name, parseColor(value)])
    );
    const surfaceLevels = [paletteColors.background, paletteColors.surface, paletteColors.surfaceHigh];
    const paletteVariables = new Map();
    const parsedColors = new Map();
    const mappedColors = new Map();

    // Estado de una activacion. stop() lo reinicia por completo.
    let sheet = null;
    let ruleTokens = new Map();
    let records = new WeakMap();
    let signatures = new WeakMap();
    let accentVotes = new Map();
    let sampledImages = new Map();
    let knownRoots = new Set();
    let hostsWithoutRoot = new Map();
    let removedElements = new Set();
    let nativeCanvasColor = white;
    let observer = null;
    let listeners = null;
    let isRunning = false;
    let needsNativeCheck = false;

    const urgentQueue = new Set();
    const normalQueue = new Set();
    const pendingImages = new Set();
    let frameRequest = 0;
    let idleRequest = 0;
    let fullPassTimer = 0;
    let hostCheckTimer = 0;

    // ---------------------------------------------------------------------
    // Hoja de estilos generada
    // ---------------------------------------------------------------------

    function getVariableName(paletteName) {
      return `--dlm-${paletteName.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    }

    function ensureSheet() {
      if (!sheet) {
        sheet = createSheet();
      }
      adoptSheet(document);
    }

    function createSheet() {
      // Limitada a pantalla para que la impresion conserve los colores originales.
      const newSheet = new CSSStyleSheet({ media: "screen" });
      const variables = Object.entries(palette).map(([name, value]) => {
        paletteVariables.set(toCssColor(parseColor(value)), `var(${getVariableName(name)})`);
        return `${getVariableName(name)}: ${value};`;
      });
      const single = `[${tokenAttribute}~="${readToken}"]`;
      const whole = `[${tokenAttribute}~="${readAllToken}"]`;
      const rules = [
        // La primera regla contiene las variables: applyAccent depende de su posicion.
        `:root { ${variables.join(" ")} --dlm-accent: ${palette.link}; --dlm-selection: ${palette.border}; }`,
        `:root[${rootAttribute}] { accent-color: var(--dlm-accent); }`,
        "::selection { background-color: var(--dlm-selection) !important; color: var(--dlm-text-primary) !important; }",
        `${single}, ${single}::before, ${single}::after { transition: none !important; }`,
        `${whole}, ${whole} *, ${whole} *::before, ${whole} *::after { transition: none !important; }`
      ];
      rules.forEach((rule, index) => newSheet.insertRule(rule, index));
      return newSheet;
    }

    // La pagina puede reasignar adoptedStyleSheets y dejar fuera nuestra hoja.
    function adoptSheet(root) {
      if (!root.adoptedStyleSheets.includes(sheet)) {
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      }
    }

    function dropSheet(root) {
      if (sheet && root.adoptedStyleSheets.includes(sheet)) {
        root.adoptedStyleSheets = root.adoptedStyleSheets.filter((item) => item !== sheet);
      }
    }

    function toSheetValue(value) {
      if (typeof value === "string") {
        return value;
      }
      const text = toCssColor(value);
      return paletteVariables.get(text) ?? text;
    }

    // Devuelve la ficha de una declaracion y crea su regla la primera vez.
    function getToken(pseudo, property, value) {
      const ruleKey = `${pseudo}|${property}|${value}`;
      let token = ruleTokens.get(ruleKey);
      if (!token) {
        token = `x${ruleTokens.size}`;
        ruleTokens.set(ruleKey, token);
        // :not(#id) suma especificidad de ID para ganar a los !important de la pagina.
        const selector = `[${tokenAttribute}~="${token}"]:not(#dlm#dlm#dlm)${pseudo}`;
        sheet.insertRule(`${selector} { ${property}: ${value} !important; }`, sheet.cssRules.length);
      }
      return token;
    }

    function getTokens(pseudo, declarations) {
      return declarations.map(([property, value]) => getToken(pseudo, property, toSheetValue(value)));
    }

    function writeTokens(element, tokens) {
      if (tokens.length > 0) {
        element.setAttribute(tokenAttribute, tokens.join(" "));
      } else {
        element.removeAttribute(tokenAttribute);
      }
    }

    // ---------------------------------------------------------------------
    // Interpretacion y remapeo de colores
    // ---------------------------------------------------------------------

    // Los formatos que colorUtils no conoce (oklch, lab...) los resuelve el
    // propio navegador pintando un pixel.
    function resolveWithCanvas(text) {
      const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
      context.fillStyle = text;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    }

    function readColor(text) {
      let color = parsedColors.get(text);
      if (!color) {
        color = parseColor(text) ?? (/^[a-z]+\(/i.test(text) ? resolveWithCanvas(text) : transparent);
        parsedColors.set(text, color);
      }
      return color;
    }

    function isNeutral(color) {
      return colorfulness(color) < config.neutralColorfulness;
    }

    function isDark(color) {
      return relativeLuminance(color) < middleLuminance;
    }

    // Nivel de superficie (0 a 2) de un fondo neutro. Lo que importa es si se
    // distinguia del fondo que tenia detras, no si era mas claro o mas oscuro:
    // tanto una tarjeta blanca sobre gris como una caja gris sobre blanco suben.
    function getSurfaceLevel(source, parent, traits) {
      const visible = blendOver(source, parent.originalBackdrop);
      const isPageBackground = parent.level === 0 && traits.coversViewport;
      const differs = minimumContrast(visible, [parent.originalBackdrop]) > config.surfaceDifference;
      let level = parent.level + (differs && !isPageBackground ? 1 : 0);
      if (traits.isField) {
        level = Math.max(level, 1);
      }
      if (traits.isPopover) {
        level = 2;
      }
      return Math.min(level, surfaceLevels.length - 1);
    }

    function mapBackground(source, parent, traits, ownText) {
      if (!isNeutral(source)) {
        return mapColorfulBackground(source, parent, ownText);
      }
      if (source.a < config.opaqueAlpha) {
        // Un velo negro tenue oscurecia un poco el fondo claro; sobre fondo oscuro
        // el efecto equivalente es aclararlo. Los velos densos (modales) se quedan.
        if (isDark(source)) {
          const isSubtle = source.a < config.subtleOverlayAlpha;
          return { color: isSubtle ? { ...white, a: source.a } : source, level: parent.level };
        }
        if (isDark(parent.originalBackdrop)) {
          return { color: source, level: parent.level };
        }
      }
      const level = getSurfaceLevel(source, parent, traits);
      return { color: { ...surfaceLevels[level], a: source.a }, level };
    }

    function mapColorfulBackground(source, parent, ownText) {
      const isPastel =
        relativeLuminance(source) > config.pastelLuminance && colorfulness(source) < config.pastelColorfulness;
      if (isPastel) {
        // Avisos y etiquetas en tono pastel: mismo matiz, version oscura.
        const { h, s } = rgbToHsl(source);
        const tinted = hslToRgb({ h, s: Math.min(s, 0.4), l: 0.2 }, source.a);
        return { color: tinted, level: Math.min(parent.level + 1, surfaceLevels.length - 1) };
      }
      // Color de marca: solo se oscurece si su propio texto claro no se leia bien.
      const hasLightText = ownText.a === 1 && relativeLuminance(ownText) > 0.5;
      const color =
        hasLightText && source.a === 1
          ? adjustLightnessForContrast(source, [ownText], config.textContrast)
          : source;
      return { color, level: parent.level };
    }

    // Color de texto o icono sobre los fondos ya remapeados, con contraste
    // garantizado. Se cachea por color de origen y fondo.
    function mapText(source, originalBackdrop, backdrops, { isLink = false, targetContrast }) {
      if (source.a === 0) {
        return source;
      }
      const visible = source.a < 1 ? blendOver(source, originalBackdrop) : source;
      const key = [toCssColor(visible), isLink, targetContrast, ...backdrops.map(toCssColor)].join("|");
      let mapped = mappedColors.get(key);
      if (!mapped) {
        const start = isDark(backdrops[0]) ? pickTextColor(visible, isLink) : visible;
        mapped = adjustLightnessForContrast(start, backdrops, targetContrast);
        mappedColors.set(key, mapped);
      }
      return mapped;
    }

    function pickTextColor(visible, isLink) {
      if (!isNeutral(visible)) {
        const { h } = rgbToHsl(visible);
        return isLink && h >= 190 && h <= 290 ? paletteColors.link : visible;
      }
      const luminance = relativeLuminance(visible);
      if (luminance < config.primaryTextLuminance) {
        return paletteColors.textPrimary;
      }
      return luminance < config.secondaryTextLuminance ? paletteColors.textSecondary : visible;
    }

    function mapBorder(source, surface) {
      // Un borde del mismo color que el relleno no debe hacerse visible.
      if (surface.originalFill && isSameColor(source, surface.originalFill)) {
        return surface.appliedFill;
      }
      const visible = blendOver(source, surface.originalBackdrop);
      const luminance = relativeLuminance(visible);
      if (!isNeutral(visible)) {
        return adjustLightnessForContrast(visible, surface.appliedBackdrops, config.borderContrast);
      }
      if (isDark(surface.originalBackdrop) && luminance > 0.4) {
        return visible;
      }
      const isEmphasized = luminance < 0.03 && source.a === 1;
      return isEmphasized ? paletteColors.textSecondary : paletteColors.border;
    }

    // Flecha CSS (caja de tamano cero con bordes): el borde hace de relleno.
    function mapArrow(source, surface) {
      return isNeutral(source) && !isDark(source)
        ? surfaceLevels[Math.max(surface.level, 1)]
        : mapText(source, surface.originalBackdrop, surface.appliedBackdrops, {
            targetContrast: config.largeTextContrast
          });
    }

    // Remapea los colores de un gradiente de interfaz. Si es contenido visual
    // devuelve image: null para que se quede como esta.
    function mapGradient(styles, parent, traits, ownText) {
      const stops = (styles.backgroundImage.match(colorFunctionPattern) ?? []).map(readColor);
      // Velo oscuro semitransparente: suele estar sobre una foto, con texto claro.
      const isScrim =
        stops.some((stop) => stop.a < 1) &&
        stops.some((stop) => stop.a >= config.subtleOverlayAlpha && relativeLuminance(stop) < 0.05);
      const isAllNeutral = stops.every((stop) => stop.a === 0 || isNeutral(stop));
      if (stops.length === 0 || isScrim || !(traits.isInterface || traits.isRoot || isAllNeutral)) {
        const isOpaque = stops.length > 0 && stops.every((stop) => stop.a === 1);
        return { image: null, isScrim, isOpaque };
      }
      const backdrops = [];
      let level = parent.level;
      const image = styles.backgroundImage.replace(colorFunctionPattern, (text) => {
        const stop = readColor(text);
        if (stop.a === 0) {
          return text;
        }
        const mapped = mapBackground(stop, parent, traits, ownText);
        level = Math.max(level, mapped.level);
        backdrops.push(blendOver(mapped.color, parent.appliedBackdrops[0]));
        return toCssColor(mapped.color);
      });
      return { image, backdrops, level, originalStop: stops.find((stop) => stop.a > 0) ?? transparent };
    }

    // ---------------------------------------------------------------------
    // Lectura de estilos
    // ---------------------------------------------------------------------

    function readStyles(computed) {
      const fontSize = parseFloat(computed.fontSize);
      return {
        color: computed.color,
        textFill: computed.webkitTextFillColor,
        backgroundColor: computed.backgroundColor,
        backgroundImage: computed.backgroundImage,
        backgroundRepeat: computed.backgroundRepeat,
        backgroundSize: computed.backgroundSize,
        backgroundClip: computed.backgroundClip,
        maskImage: computed.maskImage || computed.webkitMaskImage || "none",
        lines: [...borderSides.map((side) => `border-${side}`), "outline"].map((prefix) => ({
          property: `${prefix}-color`,
          color: computed.getPropertyValue(`${prefix}-color`),
          isVisible:
            computed.getPropertyValue(`${prefix}-style`) !== "none" &&
            parseFloat(computed.getPropertyValue(`${prefix}-width`)) > 0
        })),
        width: parseFloat(computed.width) || 0,
        height: parseFloat(computed.height) || 0,
        isBoxEmpty: computed.width === "0px" && computed.height === "0px",
        isFloating: computed.position === "absolute" || computed.position === "fixed",
        hasShadow: computed.boxShadow !== "none",
        isLargeText: fontSize >= 24 || (fontSize >= 18.66 && Number(computed.fontWeight) >= 700)
      };
    }

    // Clasifica background-image:
    //   "none"     no hay imagen, o es un icono pequeno que convive con el texto
    //   "image"    imagen que actua como fondo: se respeta junto con su texto
    //   "gradient" solo gradientes
    function classifyBackgroundImage(element, styles) {
      const { backgroundImage } = styles;
      if (backgroundImage === "none") {
        return "none";
      }
      if (!/url\(|image-set\(|paint\(|element\(/.test(backgroundImage)) {
        return "gradient";
      }
      const isStretched = /cover|contain|(?:[6-9]\d|\d{3})%/.test(styles.backgroundSize);
      const isRepeated = !/^no-repeat(, no-repeat)*$/.test(styles.backgroundRepeat);
      const isSmallBox = styles.width <= config.iconMaxWidth && styles.height <= config.iconMaxSize;
      const isIconHolder = iconContainerTags.has(element.localName) || styles.height < 80;
      const isIcon = !isRepeated && (isSmallBox || (!isStretched && isIconHolder));
      return isIcon ? "none" : "image";
    }

    // Busca imagenes entre los hijos de un contenedor. El texto de una portada
    // suele ser hermano de la foto, no hijo, y el arbol no dice que la tapa.
    function getChildMedia(container, cache) {
      let media = cache.get(container);
      if (!media) {
        media = [];
        for (const child of [...container.children].slice(0, config.maxSiblingsChecked)) {
          const mediaElement = findLeadingMedia(child);
          if (mediaElement) {
            media.push({ child, rect: mediaElement.getBoundingClientRect() });
          }
        }
        cache.set(container, media);
      }
      return media;
    }

    function findLeadingMedia(element) {
      let candidate = element;
      for (let depth = 0; depth < 3 && candidate; depth += 1) {
        if (["img", "video", "canvas"].includes(candidate.localName)) {
          return candidate;
        }
        if (!candidate.firstElementChild) {
          const styles = readStyles(getComputedStyle(candidate));
          return classifyBackgroundImage(candidate, styles) === "image" ? candidate : null;
        }
        candidate = candidate.localName === "picture" ? candidate.querySelector("img") : candidate.firstElementChild;
      }
      return null;
    }

    function isOverMedia(element, mediaCache) {
      if (!element.parentElement || isPageRoot(element)) {
        return false;
      }
      const media = getChildMedia(element.parentElement, mediaCache).filter(({ child }) => child !== element);
      if (media.length === 0) {
        return false;
      }
      const box = element.getBoundingClientRect();
      const area = box.width * box.height;
      return area > 0 && media.some(({ rect }) => {
        const overlapWidth = Math.min(box.right, rect.right) - Math.max(box.left, rect.left);
        const overlapHeight = Math.min(box.bottom, rect.bottom) - Math.max(box.top, rect.top);
        return overlapWidth > 0 && overlapHeight > 0 && (overlapWidth * overlapHeight) / area >= 0.9;
      });
    }

    function readPseudo(element, pseudo) {
      const computed = getComputedStyle(element, pseudo);
      const { content } = computed;
      if (content === "none" || content === "normal") {
        return null;
      }
      return { ...readStyles(computed), hasText: /[^"\s]/.test(content) };
    }

    function readSvg(element, styles) {
      const box = element.getBoundingClientRect();
      const shapes = [...element.querySelectorAll(shapeSelector)].slice(0, config.maxSvgShapes).map((shape) => {
        const computed = getComputedStyle(shape);
        return { shape, color: computed.color, fill: computed.fill, stroke: computed.stroke };
      });
      return {
        width: box.width || styles.width,
        height: box.height || styles.height,
        shapes,
        isInteractive: Boolean(element.closest(interactiveSelector))
      };
    }

    function readEntry(element, mediaCache) {
      const styles = readStyles(getComputedStyle(element));
      if (element.localName === "svg") {
        return { element, styles, svg: readSvg(element, styles) };
      }
      const source = readColor(styles.backgroundColor);
      return {
        element,
        styles,
        before: readPseudo(element, "::before"),
        after: readPseudo(element, "::after"),
        placeholder: element.matches("input, textarea") ? getComputedStyle(element, "::placeholder").color : null,
        isOverMedia: source.a < config.opaqueAlpha && isOverMedia(element, mediaCache),
        coversViewport:
          source.a > 0 &&
          element.offsetWidth >= window.innerWidth * 0.9 &&
          element.offsetHeight >= window.innerHeight * 0.9
      };
    }

    // Color del lienzo sin nuestros estilos: blanco, salvo que el sitio declare
    // compatibilidad con el esquema oscuro y este aplicado.
    function readCanvasColor() {
      const schemes = [
        getComputedStyle(document.documentElement).colorScheme,
        document.querySelector('meta[name="color-scheme"]')?.content ?? ""
      ].join(" ");
      const prefersDark = matchMedia("(prefers-color-scheme: dark)").matches;
      const isDarkCanvas = schemes.includes("dark") && (prefersDark || !schemes.includes("light"));
      return isDarkCanvas ? { r: 18, g: 18, b: 18, a: 1 } : white;
    }

    // html y body se tratan juntos porque el fondo de body se propaga al lienzo.
    function readRootTraits() {
      const htmlStyles = getComputedStyle(document.documentElement);
      nativeCanvasColor = readCanvasColor();
      if (readColor(htmlStyles.backgroundColor).a > 0 || htmlStyles.backgroundImage !== "none" || !document.body) {
        return { canvasColor: nativeCanvasColor, htmlFallback: paletteColors.background };
      }
      const bodyStyles = getComputedStyle(document.body);
      return {
        canvasColor: blendOver(readColor(bodyStyles.backgroundColor), nativeCanvasColor),
        // Un fondo opaco en html impediria que la imagen de body cubriera el lienzo.
        htmlFallback: bodyStyles.backgroundImage === "none" ? paletteColors.background : transparent
      };
    }

    // ---------------------------------------------------------------------
    // Calculo de cada elemento
    // ---------------------------------------------------------------------

    function createRootRecord(canvasColor) {
      return {
        rawColor: null,
        originalColor: black,
        appliedColor: paletteColors.textPrimary,
        originalBackdrop: canvasColor,
        appliedBackdrops: [paletteColors.background],
        level: 0,
        keepOriginal: false,
        isLink: false,
        isInterface: false
      };
    }

    function getParentRecord(element, rootRecord) {
      for (let parent = getFlatParent(element); parent; parent = getFlatParent(parent)) {
        const record = records.get(parent);
        if (record) {
          return record;
        }
      }
      return rootRecord;
    }

    // Calcula fondo, texto y bordes de una caja (elemento o pseudoelemento).
    // Devuelve su registro y sus declaraciones como pares [propiedad, valor].
    //
    // El registro guarda a la vez lo original y lo aplicado:
    //   rawColor          color que devuelve getComputedStyle en este momento
    //   originalBackdrop  fondo efectivo original, ya sin transparencias
    //   appliedBackdrops  fondos efectivos tras remapear (varios si es un gradiente)
    //   keepOriginal      esta sobre una imagen: ni el texto ni el fondo se tocan
    function computeBox(styles, parent, traits) {
      const declarations = [];
      const rawColor = readColor(styles.color);
      // Si coincide con lo que muestra el padre, el color es heredado y su valor
      // original es el original del padre, no el ya remapeado.
      const isInherited = parent.rawColor !== null && isSameColor(rawColor, parent.rawColor);
      const surface = {
        rawColor,
        originalColor: isInherited ? parent.originalColor : rawColor,
        appliedColor: null,
        originalBackdrop: parent.originalBackdrop,
        appliedBackdrops: parent.appliedBackdrops,
        level: parent.level,
        keepOriginal: parent.keepOriginal || Boolean(traits.isOverMedia),
        isLink: traits.isLink,
        isInterface: traits.isInterface,
        originalFill: null,
        appliedFill: null
      };

      if (/url\(|image-set\(/.test(styles.maskImage)) {
        computeMaskedIcon(styles, surface, declarations);
      } else if (traits.imageKind === "gradient" && styles.backgroundClip.includes("text")) {
        computeGradientText(styles, surface, declarations);
      } else {
        computeBackground(styles, surface, parent, traits, declarations);
      }
      computeTextColor(styles, surface, parent, isInherited, declarations);
      computeLines(styles, surface, declarations);
      return { surface, declarations };
    }

    // Icono pintado con mask-image: su background-color es en realidad su tinta.
    function computeMaskedIcon(styles, surface, declarations) {
      const ink = readColor(styles.backgroundColor);
      if (ink.a === 0 || surface.keepOriginal) {
        return;
      }
      const source = isSameColor(ink, surface.rawColor) ? surface.originalColor : ink;
      const mapped = mapText(source, surface.originalBackdrop, surface.appliedBackdrops, {
        targetContrast: config.largeTextContrast
      });
      declarations.push(["background-color", mapped]);
    }

    function computeGradientText(styles, surface, declarations) {
      if (surface.keepOriginal) {
        return;
      }
      const image = styles.backgroundImage.replace(colorFunctionPattern, (text) =>
        toCssColor(mapText(readColor(text), surface.originalBackdrop, surface.appliedBackdrops, {
          targetContrast: config.largeTextContrast
        }))
      );
      declarations.push(["background-image", image]);
    }

    function computeBackground(styles, surface, parent, traits, declarations) {
      const source = readColor(styles.backgroundColor);
      const ownText = surface.originalColor;
      const gradient =
        traits.imageKind === "gradient" && !surface.keepOriginal ? mapGradient(styles, parent, traits, ownText) : null;

      if (traits.imageKind === "image" || (gradient && !gradient.image)) {
        keepVisualBackground(source, surface, traits, gradient, declarations);
        return;
      }
      if (surface.keepOriginal && source.a < config.opaqueAlpha) {
        return;
      }
      surface.keepOriginal = false;
      if (source.a > 0) {
        const mapped = mapBackground(source, parent, traits, ownText);
        surface.level = mapped.level;
        surface.originalFill = source;
        surface.appliedFill = mapped.color;
        surface.originalBackdrop = blendOver(source, parent.originalBackdrop);
        surface.appliedBackdrops = parent.appliedBackdrops.map((backdrop) => blendOver(mapped.color, backdrop));
        if (traits.isRoot || !isSameColor(mapped.color, source)) {
          declarations.push(["background-color", mapped.color]);
        }
      } else if (traits.isRoot) {
        declarations.push(["background-color", traits.rootFallback]);
      }
      if (gradient) {
        surface.level = gradient.level;
        surface.originalBackdrop = blendOver(gradient.originalStop, surface.originalBackdrop);
        if (gradient.backdrops.length > 0) {
          surface.appliedBackdrops = gradient.backdrops;
        }
        declarations.push(["background-image", gradient.image]);
      }
    }

    // Imagen o gradiente de contenido: se conserva, y con el su texto. Si puede
    // tener zonas transparentes, debajo se repone el color original para que el
    // texto no acabe sobre el fondo oscuro de la pagina.
    function keepVisualBackground(source, surface, traits, gradient, declarations) {
      const needsOriginalBackdrop =
        !surface.keepOriginal && source.a < 1 && !gradient?.isScrim && !gradient?.isOpaque &&
        (traits.isRoot || traits.hasText());
      surface.originalBackdrop = blendOver(source, surface.originalBackdrop);
      surface.keepOriginal = true;
      if (needsOriginalBackdrop) {
        declarations.push(["background-color", surface.originalBackdrop]);
      } else if (traits.isRoot) {
        declarations.push(["background-color", source]);
      }
    }

    function computeTextColor(styles, surface, parent, isInherited, declarations) {
      const mapOptions = {
        isLink: surface.isLink,
        targetContrast: styles.isLargeText ? config.largeTextContrast : config.textContrast
      };
      const mapOwnText = (source) =>
        surface.keepOriginal ? source : mapText(source, surface.originalBackdrop, surface.appliedBackdrops, mapOptions);

      surface.appliedColor = mapOwnText(surface.originalColor);
      // Coincidir con el padre no demuestra que el color sea heredado: puede estar
      // declarado con el mismo valor. Solo se omite la regla si da igual cual sea.
      const matchesParent = !isInherited || isSameColor(surface.appliedColor, parent.appliedColor);
      if (!matchesParent || !isSameColor(surface.appliedColor, surface.rawColor)) {
        declarations.push(["color", surface.appliedColor]);
      }
      const textFill = readColor(styles.textFill);
      if (textFill.a > 0 && !isSameColor(textFill, surface.rawColor)) {
        declarations.push(["-webkit-text-fill-color", mapOwnText(textFill)]);
      }
    }

    function computeLines(styles, surface, declarations) {
      for (const line of styles.lines) {
        if (!line.isVisible) {
          continue;
        }
        const rawLine = readColor(line.color);
        const followsText = isSameColor(rawLine, surface.rawColor);
        const source = followsText ? surface.originalColor : rawLine;
        let mapped = source;
        if (!surface.keepOriginal && source.a > 0) {
          mapped = styles.isBoxEmpty ? mapArrow(source, surface) : mapBorder(source, surface);
        }
        const matchesText = !followsText || isSameColor(mapped, surface.appliedColor);
        if (!matchesText || !isSameColor(mapped, rawLine)) {
          declarations.push([line.property, mapped]);
        }
      }
    }

    // Lista los colores que pinta un SVG, sin los transparentes ni los patrones.
    function getSvgInks(shapes) {
      return shapes.flatMap(({ shape, color, fill, stroke }) =>
        [["fill", fill], ["stroke", stroke]]
          .filter(([, value]) => value !== "none" && !value.startsWith("url("))
          .map(([property, value]) => ({
            shape,
            property,
            ink: readColor(value),
            followsText: isSameColor(readColor(value), readColor(color))
          }))
          .filter(({ ink }) => ink.a > 0)
      );
    }

    function computeSvg({ styles, svg }, parent) {
      const { surface, declarations } = computeBox(
        { ...styles, backgroundColor: "transparent", lines: [] },
        parent,
        { isLink: parent.isLink, isInterface: parent.isInterface, imageKind: "none" }
      );
      if (surface.keepOriginal) {
        return { surface, declarations, shapeDeclarations: [] };
      }
      const inks = getSvgInks(svg.shapes);
      const isSmall = svg.height <= config.iconMaxSize && svg.width <= config.iconMaxWidth;
      const isMonochrome = new Set(inks.map(({ ink }) => toCssColor(ink))).size <= 1;
      // De un <use> no se puede leer la tinta del simbolo al que apunta.
      const followsText = inks.every((item) => item.followsText || item.shape.localName === "use");

      if (isSmall && isMonochrome && (svg.isInteractive || followsText)) {
        const mapInk = ({ ink, followsText: isTextInk }) =>
          isTextInk
            ? surface.appliedColor
            : mapText(ink, surface.originalBackdrop, surface.appliedBackdrops, {
                isLink: surface.isLink,
                targetContrast: config.largeTextContrast
              });
        const shapeDeclarations = inks.map((item) => ({
          shape: item.shape,
          declaration: [item.property, mapInk(item)]
        }));
        return { surface, declarations, shapeDeclarations };
      }
      return { ...computeIllustration(surface, inks, parent), shapeDeclarations: [] };
    }

    // Ilustracion o grafico: conserva hasta su currentColor. Si sus trazos eran
    // oscuros, lo unico que se anade es una placa clara detras.
    function computeIllustration(surface, inks, parent) {
      const declarations = isSameColor(surface.originalColor, parent.appliedColor)
        ? []
        : [["color", surface.originalColor]];
      const darkInks = inks.filter(
        ({ ink, followsText }) =>
          relativeLuminance(followsText ? surface.originalColor : ink) < config.darkInkLuminance
      );
      const hasDarkText = darkInks.some(({ shape }) => shape.localName === "text");
      if (config.enableLogoBacking && (hasDarkText || darkInks.length > inks.length / 2) && needsPlateBehind(surface)) {
        declarations.push(...getPlateDeclarations());
      }
      return { surface: { ...surface, appliedColor: surface.originalColor }, declarations };
    }

    // Solo tiene sentido una placa donde habia un fondo claro que ahora es oscuro.
    function needsPlateBehind(surface) {
      return !surface.keepOriginal && !isDark(surface.originalBackdrop) && isDark(surface.appliedBackdrops[0]);
    }

    function getPlateDeclarations() {
      // La sombra amplia la placa sin alterar la maquetacion.
      return [
        ["background-color", paletteColors.logoPlate],
        ["border-radius", "4px"],
        ["box-shadow", "0 0 0 4px var(--dlm-logo-plate)"]
      ];
    }

    function computeEntry(entry, rootRecord, rootTraits) {
      const { element, styles } = entry;
      const parent = getParentRecord(element, rootRecord);
      if (entry.svg) {
        return computeSvg(entry, parent);
      }
      const isRoot = isPageRoot(element);
      const traits = {
        isRoot,
        rootFallback: element === document.documentElement ? rootTraits?.htmlFallback : transparent,
        isField: element.matches(fieldSelector),
        isPopover: element.matches(popoverSelector) || (styles.hasShadow && styles.isFloating),
        isLink: parent.isLink || element.matches("a[href]"),
        isInterface: parent.isInterface || element.matches(interfaceSelector),
        isOverMedia: entry.isOverMedia,
        coversViewport: entry.coversViewport,
        imageKind: classifyBackgroundImage(element, styles),
        hasText: () => element.textContent.trim().length > 0
      };
      if (element.matches(nativeWidgetSelector)) {
        // color-scheme y accent-color ya los pintan bien; fijar su fondo los deformaria.
        const nativeStyles = { ...styles, backgroundColor: "transparent" };
        return { ...computeBox(nativeStyles, parent, { ...traits, imageKind: "none" }), declarations: [] };
      }
      const box = computeBox(styles, parent, traits);
      if (isRoot) {
        // La capa base ya da color a html y body, asi que siempre llevan regla propia.
        box.declarations = box.declarations.filter(([property]) => property !== "color");
        box.declarations.push(["color", box.surface.appliedColor]);
      } else {
        registerAccent(element, styles);
      }
      return box;
    }

    function computePseudo(element, styles, surface) {
      return computeBox(styles, surface, {
        isLink: surface.isLink,
        isInterface: surface.isInterface,
        imageKind: classifyBackgroundImage(element, styles),
        hasText: () => styles.hasText
      }).declarations;
    }

    // Reune las fichas de un elemento, sus pseudoelementos y sus trazos SVG.
    function buildWrite(entry, rootRecord, rootTraits) {
      const { element } = entry;
      const { surface, declarations, shapeDeclarations = [] } = computeEntry(entry, rootRecord, rootTraits);
      records.set(element, surface);
      const tokens = getTokens("", declarations);
      if (entry.before) {
        tokens.push(...getTokens("::before", computePseudo(element, entry.before, surface)));
      }
      if (entry.after) {
        tokens.push(...getTokens("::after", computePseudo(element, entry.after, surface)));
      }
      if (entry.placeholder && !surface.keepOriginal) {
        const mapped = mapText(readColor(entry.placeholder), surface.originalBackdrop, surface.appliedBackdrops, {
          targetContrast: config.textContrast
        });
        tokens.push(...getTokens("::placeholder", [["color", mapped]]));
      }
      const shapeTokens = new Map();
      for (const { shape, declaration } of shapeDeclarations) {
        shapeTokens.set(shape, [...(shapeTokens.get(shape) ?? []), ...getTokens("", [declaration])]);
      }
      return { element, declarations, tokens, shapeTokens };
    }

    // ---------------------------------------------------------------------
    // Color de acento, derivado de los botones de la propia pagina
    // ---------------------------------------------------------------------

    function registerAccent(element, styles) {
      const fill = readColor(styles.backgroundColor);
      if (fill.a === 1 && colorfulness(fill) > 0.35 && element.matches(accentSelector)) {
        const key = toCssColor(fill);
        accentVotes.set(key, (accentVotes.get(key) ?? 0) + 1);
      }
    }

    function applyAccent() {
      const [winner] = [...accentVotes].sort((first, second) => second[1] - first[1]);
      const accent = winner ? readColor(winner[0]) : paletteColors.link;
      const visibleAccent = adjustLightnessForContrast(accent, [paletteColors.background], config.largeTextContrast);
      const selection = adjustLightnessForContrast(accent, [paletteColors.textPrimary], config.textContrast);
      setVariable("--dlm-accent", toCssColor(visibleAccent));
      setVariable("--dlm-selection", toCssColor(selection));
    }

    function setVariable(name, value) {
      const { style } = sheet.cssRules[0];
      // Cambiar una variable heredada recalcula toda la pagina: solo si hace falta.
      if (style.getPropertyValue(name) !== value) {
        style.setProperty(name, value);
      }
    }

    // ---------------------------------------------------------------------
    // Proceso de un lote
    // ---------------------------------------------------------------------

    // Unico caso de estilo inline: la pagina fijo esa propiedad con !important en
    // el atributo style, que ninguna hoja de autor puede superar.
    function overrideInlineImportant(element, declarations) {
      const conflicts = declarations.filter(
        ([property]) => element.style?.getPropertyPriority(property) === "important"
      );
      if (conflicts.length === 0) {
        return;
      }
      const original = element.getAttribute("style");
      conflicts.forEach(([property, value]) => element.style.setProperty(property, toSheetValue(value), "important"));
      records.get(element).inlineOverride = { original, applied: element.getAttribute("style") };
    }

    function restoreInline(element) {
      const override = records.get(element)?.inlineOverride;
      // Si la pagina reescribio el atributo entretanto, el suyo es el que vale.
      if (override && element.getAttribute("style") === override.applied) {
        element.setAttribute("style", override.original);
      }
    }

    function processBatch(elements) {
      const html = document.documentElement;
      const includesRoot = elements.some(isPageRoot);

      for (const element of elements) {
        restoreInline(element);
        if (element.localName === "svg") {
          element.querySelectorAll(`[${tokenAttribute}]`).forEach((shape) => shape.removeAttribute(tokenAttribute));
        }
        element.setAttribute(tokenAttribute, readToken);
      }
      if (includesRoot) {
        // Sin la capa base se leen los colores reales de html y body.
        html.setAttribute(tokenAttribute, readAllToken);
        html.removeAttribute(rootAttribute);
      }

      const mediaCache = new Map();
      const entries = elements.map((element) => readEntry(element, mediaCache));
      const rootTraits = includesRoot ? readRootTraits() : null;
      const rootRecord = createRootRecord(rootTraits?.canvasColor ?? nativeCanvasColor);
      const writes = entries.map((entry) => buildWrite(entry, rootRecord, rootTraits));

      for (const { element, tokens, shapeTokens, declarations } of writes) {
        const activeReadToken = element === html ? readAllToken : readToken;
        writeTokens(element, [activeReadToken, ...tokens]);
        shapeTokens.forEach((list, shape) => writeTokens(shape, list));
        overrideInlineImportant(element, declarations);
      }
      if (includesRoot) {
        html.setAttribute(rootAttribute, "");
      }
      // Fuerza el calculo con las transiciones anuladas: al retirar la ficha de
      // lectura los valores ya no cambian y no se dispara ninguna animacion.
      void html.offsetWidth;
      for (const { element, tokens } of writes) {
        writeTokens(element, tokens);
        const record = records.get(element);
        record.rawColor = record.appliedColor;
        signatures.set(element, getSignature(element));
      }
    }

    // ---------------------------------------------------------------------
    // Cola de trabajo
    // ---------------------------------------------------------------------

    // Recorre el arbol en orden de documento, para que cada padre se procese
    // antes que sus hijos, y entra en los shadow roots abiertos.
    function collectElements(rootElement) {
      const result = [];
      const pending = [rootElement];
      while (pending.length > 0) {
        const element = pending.pop();
        const tagName = element.localName;
        if (ignoredTags.has(tagName)) {
          continue;
        }
        if (mediaTags.has(tagName)) {
          queueImage(element);
          continue;
        }
        result.push(element);
        if (tagName !== "svg") {
          pending.push(...getFlatChildren(element).reverse());
        }
      }
      return result;
    }

    function getFlatChildren(element) {
      const children = [...element.children];
      if (element.shadowRoot) {
        adoptShadowRoot(element.shadowRoot);
        return [...element.shadowRoot.children, ...children];
      }
      if (element.localName.includes("-") && !hostsWithoutRoot.has(element)) {
        hostsWithoutRoot.set(element, 0);
        scheduleHostCheck();
      }
      return children;
    }

    function adoptShadowRoot(shadowRoot) {
      if (!knownRoots.has(shadowRoot)) {
        knownRoots.add(shadowRoot);
        observeRoot(shadowRoot);
      }
      adoptSheet(shadowRoot);
    }

    // attachShadow no genera mutaciones: los componentes que se inicializan tarde
    // se vuelven a mirar unas cuantas veces.
    function scheduleHostCheck() {
      hostCheckTimer ||= setTimeout(() => {
        hostCheckTimer = 0;
        checkPendingHosts();
      }, config.hostCheckInterval);
    }

    function checkPendingHosts() {
      let hasPending = false;
      for (const [host, attempts] of hostsWithoutRoot) {
        if (!host.isConnected) {
          hostsWithoutRoot.delete(host);
        } else if (host.shadowRoot) {
          hostsWithoutRoot.delete(host);
          enqueueSubtree(host, true);
        } else if (attempts < config.hostCheckAttempts) {
          hostsWithoutRoot.set(host, attempts + 1);
          hasPending = true;
        }
      }
      if (hasPending) {
        scheduleHostCheck();
      }
    }

    function enqueueElements(elements, isUrgent) {
      const queue = isUrgent ? urgentQueue : normalQueue;
      for (const element of elements) {
        // Reinsertar mantiene el orden padre-hijo si el elemento ya esperaba.
        urgentQueue.delete(element);
        normalQueue.delete(element);
        queue.add(element);
      }
      scheduleWork();
    }

    function enqueueSubtree(element, isUrgent) {
      enqueueElements(collectElements(element), isUrgent);
    }

    // Urgente solo si es pequeno: lo grande se reparte en los ratos libres.
    function enqueueChangedSubtree(element) {
      enqueueSubtree(element, countDescendants(element) <= config.urgentSubtreeSize);
    }

    function enqueueEverything() {
      needsNativeCheck = true;
      enqueueSubtree(document.documentElement, false);
    }

    function scheduleFullPass() {
      clearTimeout(fullPassTimer);
      fullPassTimer = setTimeout(enqueueEverything, config.fullPassDelay);
    }

    function scheduleWork() {
      if (!isRunning) {
        return;
      }
      // requestAnimationFrame se ejecuta antes de pintar: lo urgente no parpadea.
      // Lo que no quepa en el fotograma sigue con requestIdleCallback.
      frameRequest ||= requestAnimationFrame(() => {
        frameRequest = 0;
        const deadline = performance.now() + config.frameBudget;
        runQueues(() => performance.now() < deadline);
      });
      idleRequest ||= requestIdleCallback(
        (idleDeadline) => {
          idleRequest = 0;
          runQueues(() => idleDeadline.timeRemaining() > 2);
        },
        { timeout: config.idleTimeout }
      );
    }

    function takeBatch() {
      const queue = urgentQueue.size > 0 ? urgentQueue : normalQueue;
      const batch = [];
      for (const element of queue) {
        queue.delete(element);
        if (element.isConnected) {
          batch.push(element);
        }
        // html y body van en su propio lote: leerlos obliga a retirar la capa base.
        if (batch.length >= config.batchSize || element === document.body) {
          break;
        }
      }
      return batch;
    }

    function hasQueuedWork() {
      return urgentQueue.size + normalQueue.size > 0;
    }

    function runQueues(hasTime) {
      if (!isRunning) {
        return;
      }
      handleMutations(observer.takeRecords());
      adoptSheet(document);
      knownRoots.forEach((root) => (root.host.isConnected ? adoptSheet(root) : knownRoots.delete(root)));
      releaseRemovedElements();
      do {
        const batch = takeBatch();
        if (batch.length > 0) {
          processBatch(batch);
        }
      } while (hasQueuedWork() && hasTime());

      if (!hasQueuedWork()) {
        finishPass();
      }
      // Descarta las mutaciones provocadas por este mismo trabajo.
      observer?.takeRecords();
      if (hasQueuedWork() || pendingImages.size > 0) {
        scheduleWork();
      }
    }

    function finishPass() {
      if (needsNativeCheck && document.readyState !== "loading") {
        needsNativeCheck = false;
        if (isNativeDark()) {
          onNativeDark();
          return;
        }
      }
      applyAccent();
      processPendingImages();
    }

    // ---------------------------------------------------------------------
    // Logos oscuros con transparencia
    // ---------------------------------------------------------------------

    function queueImage(element) {
      const image = element.localName === "picture" ? element.querySelector("img") : element;
      if (config.enableLogoBacking && image?.localName === "img") {
        pendingImages.add(image);
      }
    }

    // Devuelve true si la imagen es sobre todo tinta oscura sobre transparencia.
    function isDarkTransparentImage(image) {
      const key = image.currentSrc;
      if (!sampledImages.has(key)) {
        sampledImages.set(key, sampleImage(image));
      }
      return sampledImages.get(key);
    }

    function sampleImage(image) {
      const size = config.logoSampleSize;
      try {
        const context = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0, size, size);
        return hasDarkInkOverTransparency(context.getImageData(0, 0, size, size).data);
      } catch (error) {
        // SecurityError: imagen de otro origen sin CORS. Se deja como esta.
        if (error.name !== "SecurityError") {
          console.debug("DarkLightMode: no se pudo analizar una imagen", error);
        }
        return false;
      }
    }

    function hasDarkInkOverTransparency(pixels) {
      let visibleCount = 0;
      let darkCount = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index + 3] > 60) {
          visibleCount += 1;
          const luminance = relativeLuminance({ r: pixels[index], g: pixels[index + 1], b: pixels[index + 2] });
          darkCount += luminance < config.darkInkLuminance ? 1 : 0;
        }
      }
      const transparentShare = 1 - visibleCount / (pixels.length / 4);
      return visibleCount > 0 && transparentShare > 0.1 && darkCount / visibleCount > 0.6;
    }

    function processPendingImages() {
      for (const image of [...pendingImages].slice(0, config.imagesPerPass)) {
        pendingImages.delete(image);
        // Las que aun no han cargado vuelven a la cola con su evento load.
        if (!image.isConnected || !image.complete || image.naturalWidth === 0) {
          continue;
        }
        const surface = getParentRecord(image, createRootRecord(nativeCanvasColor));
        const needsPlate =
          needsPlateBehind(surface) && !isOverMedia(image, new Map()) && isDarkTransparentImage(image);
        writeTokens(image, needsPlate ? getTokens("", getPlateDeclarations()) : []);
      }
    }

    // ---------------------------------------------------------------------
    // Cambios en la pagina
    // ---------------------------------------------------------------------

    function observeRoot(root) {
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: observedAttributes
      });
    }

    function handleMutations(mutations) {
      const changedElements = new Set();
      for (const mutation of mutations) {
        if (mutation.type === "childList") {
          handleChildList(mutation);
        } else {
          changedElements.add(mutation.target);
        }
      }
      changedElements.forEach(handleAttributeChange);
    }

    function isStyleNode(node) {
      return node.localName === "style" || (node.localName === "link" && node.relList.contains("stylesheet"));
    }

    function handleChildList({ target, addedNodes, removedNodes }) {
      if (target.localName === "style" || [...addedNodes, ...removedNodes].some(isStyleNode)) {
        scheduleFullPass();
      }
      for (const node of addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && node.isConnected && !document.head?.contains(node)) {
          handleAddedElement(node);
        }
      }
      for (const node of removedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          removedElements.add(node);
          scheduleWork();
        }
      }
    }

    function handleAddedElement(element) {
      if (element.ownerSVGElement) {
        enqueueElements([getOutermostSvg(element.ownerSVGElement)], false);
      } else {
        enqueueChangedSubtree(element);
      }
    }

    function handleAttributeChange(element) {
      const isIrrelevant =
        !element.isConnected || document.head?.contains(element) ||
        mediaTags.has(element.localName) || ignoredTags.has(element.localName);
      if (isIrrelevant) {
        return;
      }
      if (element.ownerSVGElement) {
        enqueueElements([getOutermostSvg(element.ownerSVGElement)], false);
        return;
      }
      if (signatures.get(element) === getSignature(element)) {
        return;
      }
      if (isPageRoot(element)) {
        scheduleFullPass();
      } else {
        enqueueChangedSubtree(element);
      }
    }

    // Los elementos retirados vuelven a su estado original por si la pagina los
    // guarda y los reutiliza.
    function releaseRemovedElements() {
      removedElements.forEach((element) => {
        if (!element.isConnected) {
          cleanTree(element);
        }
      });
      removedElements.clear();
    }

    function cleanElement(element) {
      restoreInline(element);
      element.removeAttribute(tokenAttribute);
      records.delete(element);
    }

    function cleanTree(root) {
      if (root.nodeType === Node.ELEMENT_NODE) {
        cleanElement(root);
      }
      root.querySelectorAll(`[${tokenAttribute}]`).forEach(cleanElement);
    }

    // :hover y :focus no generan mutaciones. Se releen los elementos en los que
    // entra o de los que sale el puntero, con sus descendientes si son pocos.
    function refreshInteractionState(event) {
      const currentPath = event.composedPath().filter((node) => records.has(node));
      const relatedPath = [];
      for (let node = event.relatedTarget; node instanceof Element; node = getFlatParent(node)) {
        if (records.has(node)) {
          relatedPath.push(node);
        }
      }
      const currentSet = new Set(currentPath);
      const relatedSet = new Set(relatedPath);
      refreshPath(currentPath.filter((element) => !relatedSet.has(element)));
      refreshPath(relatedPath.filter((element) => !currentSet.has(element)));
    }

    function refreshPath(path) {
      const elements = path.filter((element) => !isPageRoot(element)).reverse();
      const smallIndex = elements.findIndex((element) => countDescendants(element) <= config.hoverSubtreeSize);
      if (smallIndex < 0) {
        enqueueElements(elements, true);
        return;
      }
      enqueueElements([...elements.slice(0, smallIndex), ...collectElements(elements[smallIndex])], true);
    }

    function handleLoad({ target }) {
      if (target.localName === "link") {
        scheduleFullPass();
      } else if (target.localName === "img") {
        queueImage(target);
        // Hasta que carga, la imagen no ocupa sitio y no se sabe que texto tapa.
        const container = target.parentElement;
        if (container && !isPageRoot(container) && countDescendants(container) <= config.hoverSubtreeSize) {
          enqueueSubtree(container, false);
        } else {
          scheduleWork();
        }
      }
    }

    // Un cambio en un control puede afectar a sus hermanos (:checked + label).
    function handleChange({ target }) {
      const container = target.parentElement;
      if (container && !isPageRoot(container)) {
        enqueueChangedSubtree(container);
      }
    }

    function addListeners() {
      listeners = new AbortController();
      const options = { capture: true, passive: true, signal: listeners.signal };
      document.addEventListener("pointerover", refreshInteractionState, options);
      document.addEventListener("focusin", refreshInteractionState, options);
      document.addEventListener("focusout", refreshInteractionState, options);
      document.addEventListener("change", handleChange, options);
      document.addEventListener("load", handleLoad, options);
      document.addEventListener("DOMContentLoaded", scheduleFullPass, options);
      window.addEventListener("load", (event) => event.target === document && scheduleFullPass(), options);
      window.addEventListener("resize", scheduleFullPass, options);
      matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleFullPass, options);
    }

    // ---------------------------------------------------------------------
    // Deteccion de paginas oscuras de forma nativa
    // ---------------------------------------------------------------------

    // Color de fondo original que hay detras de un elemento, o null si es una
    // imagen. Con el motor en marcha sale de los registros; si no, del CSS.
    function getNativeBackdrop(element, canvasColor) {
      if (isRunning) {
        const surface = records.get(element) ?? getParentRecord(element, createRootRecord(canvasColor));
        return surface.keepOriginal ? null : surface.originalBackdrop;
      }
      const layers = [];
      for (let node = element; node; node = getFlatParent(node)) {
        const { backgroundColor, backgroundImage } = getComputedStyle(node);
        if (backgroundImage.includes("url(")) {
          return null;
        }
        layers.push(readColor(backgroundColor));
        if (layers.at(-1).a === 1) {
          break;
        }
      }
      return layers.reduceRight((backdrop, layer) => blendOver(layer, backdrop), canvasColor);
    }

    // Baja por los contenedores que ocupan casi toda la pagina: en muchas
    // aplicaciones el fondo real esta en un div, no en body.
    function findMainSurface() {
      let main = document.body;
      const minimumWidth = window.innerWidth * 0.9;
      const minimumHeight = Math.max(window.innerHeight, main.offsetHeight) * 0.9;
      const isMainChild = (child) =>
        !mediaTags.has(child.localName) && child.offsetWidth >= minimumWidth && child.offsetHeight >= minimumHeight;
      for (let depth = 0; depth < 6; depth += 1) {
        const next = [...main.children].find(isMainChild);
        if (!next) {
          break;
        }
        main = next;
      }
      return main;
    }

    // Luminancia media de los fondos visibles en una cuadricula de 3 x 3 puntos.
    function getSampledLuminance(canvasColor) {
      const positions = [0.2, 0.5, 0.8];
      const luminances = positions
        .flatMap((x) => positions.map((y) => document.elementFromPoint(window.innerWidth * x, window.innerHeight * y)))
        .filter((element) => element && !mediaTags.has(element.localName))
        .map((element) => getNativeBackdrop(element, canvasColor))
        .filter(Boolean)
        .map(relativeLuminance);
      return luminances.length > 0 ? luminances.reduce((total, value) => total + value, 0) / luminances.length : null;
    }

    function measureNativeDark(canvasColor) {
      const mainBackdrop = getNativeBackdrop(findMainSurface(), canvasColor);
      if (!mainBackdrop || relativeLuminance(mainBackdrop) >= config.nativeDarkLuminance) {
        return false;
      }
      const sampledLuminance = getSampledLuminance(canvasColor);
      return sampledLuminance === null || sampledLuminance < config.nativeDarkLuminance;
    }

    // Exige las dos cosas: que el contenedor principal sea oscuro (una cabecera
    // oscura no basta) y que lo visible tambien (descarta la tipica columna
    // blanca sobre un body oscuro).
    function isNativeDark() {
      if (!document.body) {
        return false;
      }
      if (isRunning) {
        return measureNativeDark(nativeCanvasColor);
      }
      const html = document.documentElement;
      if (!html.hasAttribute(rootAttribute)) {
        return measureNativeDark(readCanvasColor());
      }
      html.setAttribute(tokenAttribute, readAllToken);
      html.removeAttribute(rootAttribute);
      const result = measureNativeDark(readCanvasColor());
      html.setAttribute(rootAttribute, "");
      void html.offsetWidth;
      html.removeAttribute(tokenAttribute);
      return result;
    }

    // ---------------------------------------------------------------------
    // Ciclo de vida
    // ---------------------------------------------------------------------

    // Muestra solo el fondo oscuro, sin tocar todavia ningun elemento.
    function showBase() {
      ensureSheet();
      document.documentElement.setAttribute(rootAttribute, "");
    }

    function start() {
      if (isRunning) {
        return;
      }
      showBase();
      isRunning = true;
      observer = new MutationObserver(handleMutations);
      observeRoot(document);
      addListeners();
      enqueueEverything();
    }

    function cancelPendingWork() {
      cancelAnimationFrame(frameRequest);
      cancelIdleCallback(idleRequest);
      clearTimeout(fullPassTimer);
      clearTimeout(hostCheckTimer);
      frameRequest = 0;
      idleRequest = 0;
      hostCheckTimer = 0;
      urgentQueue.clear();
      normalQueue.clear();
      pendingImages.clear();
    }

    // Revierte todo lo que el motor haya anadido a la pagina.
    function stop() {
      isRunning = false;
      observer?.disconnect();
      listeners?.abort();
      cancelPendingWork();

      removedElements.forEach(cleanTree);
      knownRoots.forEach((root) => {
        cleanTree(root);
        dropSheet(root);
      });
      cleanTree(document);
      dropSheet(document);
      document.documentElement.removeAttribute(rootAttribute);

      mappedColors.clear();
      observer = null;
      listeners = null;
      sheet = null;
      ruleTokens = new Map();
      records = new WeakMap();
      signatures = new WeakMap();
      accentVotes = new Map();
      sampledImages = new Map();
      knownRoots = new Set();
      hostsWithoutRoot = new Map();
      removedElements = new Set();
    }

    return { showBase, start, stop, isNativeDark };
  }

  globalThis.createThemeEngine = createThemeEngine;
})();
