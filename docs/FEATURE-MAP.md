FEATURE | ROUTE
--- | ---
VER LANDING | "/"
IR A PLANES DESDE LANDING | "/" > Header > Link "Precios" (en "/en": "Pricing"); navbar sin "Producto"
IR A BLOG DESDE LANDING | "/" > Header > Link "Blog"
IR A BLOG DESDE LANDING | "/" > Footer > "Blog"
IR A LOGIN DESDE LANDING | "/" > Header > Botón "Ingresar"
IR A REGISTRO DESDE LANDING | "/" > Header > Botón "Crear cuenta"
CAMBIAR IDIOMA | "/" > Selector de idioma > "English" ("/en")
MODO OSCURO | Header público, sidebar y páginas con selector de idioma > Botón luna/sol a la derecha del idioma > data-theme="dark" en <html> (localStorage "leadta-theme")
LINKS LEGALES DEL FOOTER | "/" > Footer > "Términos y condiciones" / "Política de privacidad"
DESCRIBIR PRODUCTO EN LANDING | "/" > Hero > Recuadro (toggle "Texto" / "Web") > Flecha > POST "/api/explore/start" (sin Cloudflare Turnstile; cupo diario por IP) > "/explorar"
EXPLORAR NEGOCIO DESDE LA APP | "/campanas" (estado vacío; "Analizar en Explorar") > Mismo recuadro de la landing > POST "/api/explore/start" con sesión (corrida ligada a la cuenta; cupo diario por cuenta, sin mostrar el límite; error "Ya has analizado muchos negocios…") > "/explorar" > al terminar, POST "/api/explore/claim" > "Enviar" > "/propuestas"
VENDO SERVICIOS | "/" > Hero > Link "Vendo servicios" > Popup 3 preguntas > "Generar mis campañas"
AVANCE MANUAL EN /explorar (SOLO ENVIROMENT=dev) | "/explorar" > paso 1 corre solo > pasos 2, 3 y 5 esperan botón "Continuar" (el 4 espera "Buscar clientes para …")
EXPLORAR 5 PASOS | "/explorar" > Investigar > Competidores (10 a 16, locales e internacionales, con subtítulo por grupo; "Regenerar" a la izquierda de "Continuar", solo dev: recalcula sin caché) > Campañas > elegir campaña + "Buscar clientes para …" > 50 clientes (Apify) > 10 propuestas WhatsApp/Gmail (POST "/api/explore/[step]", stream NDJSON: ficha en vivo; ficha terminada 5 s antes de avanzar). Sin clientes con WhatsApp/email: aviso y volver a elegir campaña. Paso 5 con sesión: sin tarjeta de prueba, botón "Continuar →" (reclama y va a "/propuestas"); sin sesión: tarjeta de prueba y "Crear cuenta Gratis"
EXPLORAR SIN CORRIDA | "/explorar" sin cookie > Estado vacío > "Empezar desde el inicio" (sin sesión: "/"; con sesión: "/negocios?nuevo=1")
CORREGIR DATOS DEL PASO 1 | "/explorar" > Barra lateral > Paso 1 > "¿Los datos están mal?" > Descripción / Ubicación > "Guardar" (PATCH "/api/explore") > Regenera pasos 2-5 (máx. 3 cambios / 10 min por IP)
ENVIAR PROPUESTA BLOQUEADO | "/explorar" > Paso 5 > editar texto (opcional) > "Enviar" ("Preparando tus propuestas…") > POST "/api/explore/claim" con las ediciones > con sesión: "/propuestas"; sin sesión: ediciones guardadas (PATCH "/api/explore" {edits}) + Popup "Crea tu cuenta para enviar" (con aviso "Probá 7 días gratis con el Plan Free"); otro fallo: mensaje de error
PRUEBA 7 DÍAS PLAN FREE | Cuentas creadas desde 2026-11-26 (lib/trial.ts): 7 días sin plan; vencida > páginas privadas redirigen a "/pricing" con aviso; APIs privadas 401 (salvo auth, subscriptions, mercadopago)
PASAR LEADS DE EXPLORAR A LA CUENTA | Registro / Login con email / Google con cookie "leadta_explore" (o corrida ligada al terminar en "/explorar") > Lote nuevo en "/lead-suite?tab=leads&view=lotes" + negocio (el negocio de la corrida queda activo), campañas y propuestas con las ediciones. Corrida sin terminar: queda ligada a la cuenta y se completa al terminar. Desde el popup de registro de "/explorar": al entrar va a "/propuestas"; login normal: "?next=" o "/leadtita"
VER PLANES Y PRECIOS | "/pricing"
CAMBIAR MONEDA DE PRECIOS | "/pricing" > Cards de planes: ARS principal + "aprox. USD" secundario (sin toggle)
SUSCRIBIRSE A PLAN | "/pricing" > Botón "Suscribirme" > POST "/api/subscriptions"
CONFIRMAR SUSCRIPCIÓN | Checkout Mercado Pago > back_url GET "/api/subscriptions/confirm?preapproval_id="
WEBHOOK DE PAGOS MERCADO PAGO | POST "/api/mercadopago/webhook"
LEER BLOG | "/blog"
LEER ARTÍCULO DEL BLOG | "/blog/[slug]"
VER TÉRMINOS | "/terminos"
VER PRIVACIDAD | "/privacidad"
INICIAR SESIÓN | "/login" > Formulario > POST "/api/auth/login"
INICIAR SESIÓN CON GOOGLE | "/login" > Botón "Continuar con Google" > "/api/auth/google". Fallo: "/login?authError=google" muestra el error solo si "/api/auth/me" confirma que no hay sesión (callback duplicado con sesión ya creada: entra a la app sin error)
REGISTRAR USUARIO | "/register" > Formulario > POST "/api/auth/register"
VERIFICAR EMAIL | "/verificar" > POST "/api/auth/verify-email"
RESTABLECER CONTRASEÑA | "/restablecer" > POST "/api/auth/password-reset"
CERRAR SESIÓN | Sidebar > Botón "Cerrar sesión" > POST "/api/auth/logout"
CONSULTAR SESIÓN | GET "/api/auth/me"
CRÉDITOS EN NAVBAR MOBILE | Navbar mobile (<901px) > Pill "Créditos <n>" > "/pricing"
SCROLL ENCADENADO EN LISTAS DEL CHAT | "/leadtita" > Lista de resultados o revisión de lote > Al llegar al borde, el scroll sigue en el chat
CHAT LEADTITA | "/leadtita" > Chat > POST "/api/lead-suite/chat"
CONVERSACIONES DE LEADTITA | "/leadtita" > Historial de conversaciones > "/api/leadtita/conversations"
LEAD SUITE DASHBOARD | "/lead-suite" > Pestañas "Resumen" (?tab=metrics, primera) | "Contactados" (por defecto, sin ?tab) | "Mis leads" | "Reporte semanal" > GET "/api/lead-suite/dashboard" (sin panel ni pestaña de Leadtita; el chat vive en "/leadtita")
RESPUESTAS RECIENTES Y SEGUIMIENTOS PAGINADOS | "/lead-suite" (pestaña "Contactados") > Tarjetas "Seguimientos pendientes" y "Respuestas recientes" (9 y 7 por página, máx. ~730px a 1440, "Anterior"/"Siguiente") > GET "/api/lead-suite/dashboard" (`recentContacts` = solo respuestas que cuentan; una respuesta a menos de 2 min del último envío es automática y no cuenta en tarjeta, tasa de respuesta, métricas ni heatmap: lib/lead-suite.ts MIN_HUMAN_REPLY_DELAY_MS)
CONTACTOS DE LEAD SUITE | "/lead-suite" > Contactos > "/api/lead-suite/contacts"
ACTUALIZACIÓN AUTOMÁTICA DE CONTACTADOS | "/lead-suite" (pestaña "Contactados") > Toggle "Actualización Automática" > GET/PUT "/api/lead-suite/auto-update" · Vercel Cron diario 11:00 UTC (08:00 ART) > GET "/api/lead-suite/contacts-auto-update" (CRON_SECRET) > syncWhatsAppContacts con los refs guardados (requiere migración 1796000000)
PROGRAMAR MENSAJES | "/lead-suite" > Diálogo "Programar" > "/api/scheduled"
VER MIS NEGOCIOS | Sidebar > "Mis negocios" ("/negocios") > GET "/api/businesses" (ficha + competidores locales e internacionales; vacío > recuadro para explorar un negocio; botón "Nuevo negocio" abre el mismo recuadro; chip "Activo" en el negocio activo) · Menú de la tarjeta > "Administrar" > Diálogo > PATCH "/api/businesses/<id>" · "Eliminar" > Confirmación > DELETE "/api/businesses/<id>" (borra sus campañas y propuestas; si era el activo, queda activo el más reciente)
CREAR NEGOCIO | Sidebar > Selector de negocio > "+ Nuevo negocio" (o "Crear negocio" sin negocios) o "/negocios" > "Nuevo negocio" > "/negocios?nuevo=1" (recuadro abierto: "Texto" / "Web" / "Vendo servicios") > POST "/api/explore/start" con sesión > "/explorar" (5 pasos; link "Volver" a "/negocios") > "Continuar →" > POST "/api/explore/claim" > negocio activo + campañas + propuestas > "/propuestas" · "/onboarding?new=1" redirige a "/negocios?nuevo=1"; "/onboarding?business=<id>" a "/propuestas?business=<id>"; "/onboarding" a "/negocios"
CAMBIAR NEGOCIO ACTIVO | Sidebar > Label "Negocio activo" (oculto con sidebar colapsado) > Selector de negocio > Elegir negocio > PATCH "/api/businesses/active" (Leadtita y análisis usan el negocio activo) · "/negocios" > Menú de la tarjeta > "Usar como negocio activo" > mismo PATCH (el sidebar se actualiza)
NEGOCIO DESDE PERFIL COMERCIAL | Sidebar > Selector de negocio (GET "/api/businesses") > Cuenta sin negocios con perfil comercial > Se crea el negocio desde el perfil y queda activo (una vez)
VER CAMPAÑAS DE UN NEGOCIO | "/negocios" > Botón "Ver campañas" > "/campanas?business=<id>" (chip "Quitar filtro")
VER MIS CAMPAÑAS | Sidebar > "Mis campañas" ("/campanas") > GET "/api/sales-campaigns" > Tarjetas con "N leads" y "N propuestas" / "Sin propuestas"; abre la campaña de "?campaign=<id>" o, si no, la más reciente con propuestas; con "?business=<id>": encabezado con competidores del negocio (Locales/Internacionales) y "Rubros que mejor van" ordenados por % de encaje; sin campañas: "Generar campañas" (POST "/api/sales-campaigns/generate") o "Analizar en Explorar"; negocio ajeno o inexistente: "No encontramos este negocio"
VER LEADS DE UNA CAMPAÑA | "/campanas" > Tarjeta de campaña > GET "/api/sales-campaigns/<id>/leads"
BUSCAR MÁS LEADS DE UNA CAMPAÑA | "/campanas" > Botón "Buscar más leads" > POST "/api/sales-campaigns/<id>/search"
OMITIR LEADS YA OBTENIDOS (SIN COBRO) | "/campanas" > Botón "Buscar más leads" > aviso "Se omitieron X leads que ya tenías…" y "/leadtita" > confirmar búsqueda > mensaje "Se omitieron X leads…" (skippedOwned de runBusinessSearch; vale también para MCP y top-ups)
VER MIS PROPUESTAS | Sidebar > "Mis propuestas" ("/propuestas") o "/campanas" > "Ver propuestas" (solo si la campaña tiene propuestas; "/propuestas?campaign=<id>") > subsidebar "Todas las propuestas" junto al sidebar (buscador, contador; móvil: lista → detalle → "Volver a la lista") > GET "/api/proposals" (feed unificado: propuestas de /explorar y borradores de Leadtita, editables y enviables, etiquetados "Propuesta"/"Leadtita"; más mensajes programados de Leadtita de solo lectura; con filtro solo propuestas) · Sin propuestas: "Iniciá propuestas con Leadtita" > "Ir a Leadtita" ("/leadtita"); filtro sin resultados: "Esta campaña no tiene propuestas"
EDITAR PROPUESTA | "/propuestas" > Asunto / Mensaje > Botón "Guardar" > PATCH "/api/proposals/<id>" (enviadas: solo lectura)
ENVIAR PROPUESTA | "/propuestas" > Botón "Enviar" > POST "/api/proposals/<id>/send" (sin WhatsApp/Gmail > link "Ir a Integraciones")
EXPORTAR LEADS CSV/XLSX | "/lead-suite?tab=leads" > "Exportar CSV" / "Exportar Excel" > "Todos": GET "/api/export/{csv,xlsx}?status=&q=" (todos los leads de la cuenta con búsqueda y filtro, tope 5000 filas) · Lote abierto: "?batchId=<id>"
VER LEADS (TODOS / LOTES) | "/lead-suite?tab=leads" > Selector "Todos | Lotes" ("?view=lotes"; "Todos" = todos los leads con búsqueda y filtro de estado)
VER LEADS POR LOTE | "/lead-suite?tab=leads&view=lotes" > Lote ("&batch=<id>") > GET "/api/batches" + "/api/leads?batchId=<id>" · "/historial?batch=<id>" redirige acá
CONECTAR INTEGRACIONES (GOOGLE / WHATSAPP) | "/integraciones" > Botones "Conectar" (Gmail/Calendar/Drive y WhatsApp quedan conectados al negocio activo; plan y topes son por cuenta)
AUTORIZAR CLIENTE OAUTH (MCP) | "/oauth/authorize"
SERVIDOR MCP | POST "/api/mcp" + "/.well-known/oauth-authorization-server"
PANEL OWNER | "/owner" > GET "/api/owner/me"
BANDERA DEL PAÍS EN WHATSAPP DE USUARIOS | "/owner?s=usuarios" > Tabla > columna WhatsApp (bandera según prefijo, a la derecha del número)
GENERAR LINK CON UTM | "/owner?s=analiticas" > "Generador de links con UTM" > Red social + campaña > "Copiar" (solo navegador, no guarda)
ENVIAR FEEDBACK | Sidebar > Botón "¡Ayuda a mejorar Leadta!" > POST "/api/feedback"
ESTADO DEL SERVICIO | GET "/api/status"
PÁGINA 404 | Ruta inexistente > Not found
