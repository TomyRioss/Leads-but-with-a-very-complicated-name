// Modelos de mensaje predefinidos del sistema (Lead Suite > Mensajes en Leadtita).
// Viven en código: no se guardan en la base ni se editan. Para sumar uno, agregá un objeto a este array.
// `text` usa placeholders entre corchetes ([local], [ciudad]…); `context` explica cómo y cuándo usarlo.

export type MessageModelPreset = {
  /** Estable y único; no colisiona con ids de PocketBase (15 alfanuméricos) por el prefijo. */
  id: string;
  name: string;
  text: string;
  context: string;
};

export const MESSAGE_MODEL_PRESETS: readonly MessageModelPreset[] = [
  {
    id: "preset-desarrollo-web",
    name: "Desarrollo Web",
    text: "Hola, ¿qué tal? Soy [nombre], de [estudio] ([ciudad]). Vi en Google que [local] atiende [horario] en [dirección], con [promedio] de promedio en [N] reseñas. No encontré una web donde eso se vea de un vistazo. Puede ayudar a sumar clientes nuevos sin que tengan que preguntar por mensaje. ¿Quién se encarga de la comunicación de [local]?",
    context: "Lo que lo hace funcionar es que el dato (horario, dirección, reseñas) es real y lo verifiqué en Google Maps antes de mandarlo. Si el bot lo arma sin chequear, queda como mensaje masivo. Sin precio y con una sola pregunta al final.",
  },
];
