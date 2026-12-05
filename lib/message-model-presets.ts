// Modelos de mensaje predefinidos del sistema (Lead Suite > Mensajes y selector de modelo en Leadtita).
// Viven en código: no se guardan en la base ni se editan, y están disponibles para todas las cuentas desde el arranque.
// Para sumar uno, agregá un objeto a este array con su versión es y en.
// `text` usa placeholders entre corchetes ([local], [ciudad]…); `context` explica cómo y cuándo usarlo; `scope` es el rubro al que apunta (opcional).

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
      text: "Hola, ¿qué tal? Soy [nombre], de [estudio] ([ciudad]). Vi en Google que [local] atiende [horario] en [dirección], con [promedio] de promedio en [N] reseñas. No encontré una web donde eso se vea de un vistazo. Puede ayudar a sumar clientes nuevos sin que tengan que preguntar por mensaje. ¿Quién se encarga de la comunicación de [local]?",
      context: "Lo que lo hace funcionar es que el dato (horario, dirección, reseñas) es real y lo verifiqué en Google Maps antes de mandarlo. Si el bot lo arma sin chequear, queda como mensaje masivo. Sin precio y con una sola pregunta al final.",
    },
    en: {
      name: "Web Development",
      text: "Hi, how are you? I'm [name], from [studio] ([city]). I saw on Google that [local] is open [hours] at [address], rated [average] on average across [N] reviews. I couldn't find a website where that shows at a glance. It can help bring in new customers without them having to message to ask. Who handles communication for [local]?",
      context: "It works because the data (hours, address, reviews) is real and I checked it on Google Maps before sending. If the bot builds it without checking, it reads as a mass message. No price and a single question at the end.",
    },
  },
  {
    id: "preset-saas",
    es: {
      name: "SaaS",
      scope: "Software como servicio",
      text: "Hola, ¿qué tal? Soy [nombre], de [producto]. Vi que [local] atiende [horario] en [dirección] y pensé que hoy deben llevar [turnos, pedidos o stock] a mano. [producto] lo junta en un solo lugar y evita que se pierdan clientes por errores o demoras. Se prueba gratis, sin instalar nada. ¿Quién se encarga de eso en [local]?",
      context: "Elige un solo problema concreto para ese rubro (turnos, pedidos, stock, cobros) y nómbralo en el mensaje. Menciona la prueba gratis, no el precio. Cierra con una sola pregunta para llegar a quien decide.",
    },
    en: {
      name: "SaaS",
      scope: "Software as a service",
      text: "Hi, how are you? I'm [name], from [product]. I saw that [local] is open [hours] at [address] and figured you probably handle [appointments, orders or stock] by hand today. [product] puts it all in one place and stops customers from slipping away because of mistakes or delays. You can try it free, nothing to install. Who handles that at [local]?",
      context: "Pick one concrete pain for that line of business (appointments, orders, stock, payments) and name it in the message. Mention the free trial, not the price. Close with a single question to reach the decision maker.",
    },
  },
  {
    id: "preset-servicios",
    es: {
      name: "Servicios",
      scope: "Agencias de marketing, desarrollo web, etc.",
      text: "Hola, ¿qué tal? Soy [nombre], de [agencia] ([ciudad]). Trabajamos con negocios como [local] en [servicio]. Vi que atienden [horario] en [dirección] y creo que hay lugar para [resultado] sin que tengan que ocuparse ustedes. Si le interesa, le mando un ejemplo de lo que haríamos para [local]. ¿Quién decide estos temas ahí?",
      context: "Reemplaza [servicio] y [resultado] por algo concreto y medible (por ejemplo, más consultas por mes). Ofrece un ejemplo hecho para ese local, no una reunión. Sin precio y con una sola pregunta al final.",
    },
    en: {
      name: "Services",
      scope: "Marketing agencies, web development, etc.",
      text: "Hi, how are you? I'm [name], from [agency] ([city]). We work with businesses like [local] on [service]. I saw that you're open [hours] at [address] and I think there's room for [result] without you having to take it on yourselves. If you like, I can send you an example of what we'd do for [local]. Who decides these things there?",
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
