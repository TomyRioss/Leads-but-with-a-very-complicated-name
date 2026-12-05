// Modelos de mensaje predefinidos del sistema (Lead Suite > Mensajes y selector de modelo en Leadtita).
// Viven en código: no se guardan en la base ni se editan, y están disponibles para todas las cuentas desde el arranque.
// Para sumar uno, agregá un objeto a este array con su versión es y en.
// `text` usa variables {nombre_lead}, {mi_negocio}… (las que reemplaza applyTemplate en lib/proposal-templates.ts) y deja entre corchetes [nombre], [ciudad]… lo que no tiene variable y se completa a mano.
// `context` explica cómo y cuándo usarlo; `scope` es el rubro al que apunta (opcional).

export type MessageModelPresetLocale = "es" | "en";

export type MessageModelPresetCopy = {
  name: string;
  text: string;
  context: string;
  scope?: string;
};

export type MessageModelPreset = {
  /** Estable y único; no colisiona con ids de PocketBase (15 alfanuméricos) por el prefijo. */
  id: string;
} & MessageModelPresetCopy;

const PRESETS: readonly { id: string; es: MessageModelPresetCopy; en: MessageModelPresetCopy }[] = [
  {
    id: "preset-desarrollo-web",
    es: {
      name: "Desarrollo Web",
      text: "Hola, ¿qué tal? Soy [nombre], de {mi_negocio} ([ciudad]). Vi en Google que {nombre_lead} atiende [horario] en [dirección], con [promedio] de promedio en [N] reseñas. No encontré una web donde eso se vea de un vistazo. Puede ayudar a sumar clientes nuevos sin que tengan que preguntar por mensaje. ¿Quién se encarga de la comunicación de {nombre_lead}?",
      context: "Lo que lo hace funcionar es que el dato (horario, dirección, reseñas) es real y lo verifiqué en Google Maps antes de mandarlo. Si el bot lo arma sin chequear, queda como mensaje masivo. Sin precio y con una sola pregunta al final.",
    },
    en: {
      name: "Web Development",
      text: "Hi, how are you? I'm [name], from {mi_negocio} ([city]). I saw on Google that {nombre_lead} is open [hours] at [address], rated [average] on average across [N] reviews. I couldn't find a website where that shows at a glance. It can help bring in new customers without them having to message to ask. Who handles communication for {nombre_lead}?",
      context: "It works because the data (hours, address, reviews) is real and I checked it on Google Maps before sending. If the bot builds it without checking, it reads as a mass message. No price and a single question at the end.",
    },
  },
  {
    id: "preset-saas",
    es: {
      name: "SaaS",
      scope: "Software como servicio",
      text: "Hola, ¿qué tal? Soy [nombre], de {mi_negocio}. Vi que {nombre_lead} atiende [horario] en [dirección] y pensé que hoy deben llevar [turnos, pedidos o stock] a mano. {mi_negocio} lo junta en un solo lugar y evita que se pierdan clientes por errores o demoras. Se prueba gratis, sin instalar nada. ¿Quién se encarga de eso en {nombre_lead}?",
      context: "Elige un solo problema concreto para ese rubro (turnos, pedidos, stock, cobros) y nómbralo en el mensaje. Menciona la prueba gratis, no el precio. Cierra con una sola pregunta para llegar a quien decide.",
    },
    en: {
      name: "SaaS",
      scope: "Software as a service",
      text: "Hi, how are you? I'm [name], from {mi_negocio}. I saw that {nombre_lead} is open [hours] at [address] and figured you probably handle [appointments, orders or stock] by hand today. {mi_negocio} puts it all in one place and stops customers from slipping away because of mistakes or delays. You can try it free, nothing to install. Who handles that at {nombre_lead}?",
      context: "Pick one concrete pain for that line of business (appointments, orders, stock, payments) and name it in the message. Mention the free trial, not the price. Close with a single question to reach the decision maker.",
    },
  },
  {
    id: "preset-servicios",
    es: {
      name: "Agencias",
      scope: "Marketing, desarrollo web y más",
      text: "Hola, ¿qué tal? Soy [nombre], de {mi_negocio} ([ciudad]). Trabajamos con negocios como {nombre_lead} en [servicio]. Vi que atienden [horario] en [dirección] y creo que hay lugar para [resultado] sin que tengan que ocuparse ustedes. Si le interesa, le mando un ejemplo de lo que haríamos para {nombre_lead}. ¿Quién decide estos temas ahí?",
      context: "Reemplaza [servicio] y [resultado] por algo concreto y medible (por ejemplo, más consultas por mes). Ofrece un ejemplo hecho para ese local, no una reunión. Sin precio y con una sola pregunta al final.",
    },
    en: {
      name: "Agencies",
      scope: "Marketing, web development and more",
      text: "Hi, how are you? I'm [name], from {mi_negocio} ([city]). We work with businesses like {nombre_lead} on [service]. I saw that you're open [hours] at [address] and I think there's room for [result] without you having to take it on yourselves. If you like, I can send you an example of what we'd do for {nombre_lead}. Who decides these things there?",
      context: "Replace [service] and [result] with something concrete and measurable (for example, more inquiries per month). Offer an example made for that business, not a meeting. No price and a single question at the end.",
    },
  },
];

/** Predefinidos en el idioma pedido (es por defecto). */
export function getMessageModelPresets(locale: string = "es"): MessageModelPreset[] {
  const key: MessageModelPresetLocale = locale === "en" ? "en" : "es";
  return PRESETS.map((preset) => ({ id: preset.id, ...preset[key] }));
}

export const isMessageModelPresetId = (id: unknown): id is string => typeof id === "string" && PRESETS.some((preset) => preset.id === id);

/** Compatibilidad: predefinidos en español. */
export const MESSAGE_MODEL_PRESETS: readonly MessageModelPreset[] = getMessageModelPresets("es");
