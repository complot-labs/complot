/**
 * Words of the catalogue's entries: its groups, what each listed service lets
 * an agent do, how each connects, and the key field. Service names are never
 * here: they are the services' own (`APP_CATALOG`).
 */
import { defineStrings } from '../../../../../shared/i18n';

export const entryStrings = defineStrings({
  en: {
    // The groups, in the order of APP_KINDS.
    groupMarketing: 'Marketing and sales',
    groupData: 'Data and the web',
    groupMoney: 'Payments and stores',
    groupMessages: 'Mail and messages',
    groupWork: 'Work and projects',
    groupSoftware: 'Development',
    groupHubs: 'Automation',

    // How an entry connects, said once, under its name.
    waySignIn: (app: string) => `${app}’s own server, with your sign-in`,
    wayKey: (app: string) => `${app}’s own server, with a key`,
    waySignInOrKey: (app: string) => `${app}’s own server, with your sign-in or a key`,
    wayOwnApp: (app: string) => `${app}’s own server, through an app you register with ${app}`,
    wayBrowser: 'In an agent’s browser, signed in as you',
    wayStore: (app: string) => `${app}’s own API, through an app you make for your store`,
    wayMail: (app: string) => `${app}’s own mail servers, with an app password`,
    browserWhat: (agent: string, app: string) =>
      `${agent} uses ${app} in its own browser, signed in as you`,
    browserWhatMany: (app: string) => `An agent uses ${app} in its own browser, signed in as you`,
    browserNeedsAgent: 'Create an agent first: the sign-in stays on its computer',
    signInOn: (agent: string) => `Sign in on ${agent}’s computer`,
    browserAlso: 'Or in an agent’s browser',

    // The person's own app: registered once with the service, then signed in to as any other.
    // Each step takes the service's name, then its own words (its menus, fields and labels).
    ownSteps: 'Set up once',
    ownSecretKept: 'The secret is kept in the store Windows protects and never shown again',
    ownMissing: (field: string) => `Paste the ${field}`,
    ownCopy: 'Copy the address',
    ownOpen: (host: string) => `Open ${host}`,
    ownStep1MetaAds: (_app: string, place: string, useCase: string) =>
      `At ${place}, create an app with the use case “${useCase}”`,
    ownStep2MetaAds: (_app: string, field: string) =>
      `Add this address to its ${field}, and keep the app in development mode`,
    ownStep3MetaAds: (_app: string, id: string) => `Paste its ${id} below`,
    ownStep1Hubspot: (app: string, menu: string, page: string) =>
      `In your ${app} account, open ${menu} › ${page} and create a connector`,
    ownStep2Hubspot: (_app: string, field: string) => `Use this address as its ${field}`,
    ownStep3Hubspot: (_app: string, id: string, secret: string) =>
      `Tick the scopes the agent needs, then paste its ${id} and ${secret}`,
    ownStep1Google: (app: string) =>
      `Follow ${app}’s personal setup for its tool servers: it turns on what they need, and the app needs no review`,
    ownStep2Google: (_app: string, type: string) =>
      `Choose ${type} as the client type: it comes back to this computer with no address to add`,
    ownStep3Google: (_app: string, box: string, id: string, secret: string) =>
      `Keep “${box}” ticked, then paste its ${id} and ${secret}`,
    ownStep1Slack: (app: string) => `On ${app}’s apps page, create an app in your own workspace`,
    ownStep2Slack: (_app: string, field: string, pkce: string) =>
      `Add this address to its ${field}, and turn on ${pkce}`,
    ownStep3Slack: (_app: string, id: string) =>
      `Add the user scopes the agent needs, install the app in your workspace, then paste its ${id}`,
    ownStep1Asana: (app: string, type: string) =>
      `In ${app}’s developer console, create an app of the type ${type}`,
    ownStep2Asana: (_app: string, field: string) => `Add this address to its ${field}`,
    ownStep3Asana: (_app: string, section: string, id: string, secret: string) =>
      `Under ${section}, choose your workspace, then paste its ${id} and ${secret}`,
    ownStep1Box: (_app: string, a: string, b: string, c: string, plan: string) =>
      `Your admin opens ${a} › ${b} › ${c} and adds credentials. It needs a ${plan} account.`,
    ownStep2Box: () => 'Set its redirect address to this one',
    ownStep3Box: (_app: string, id: string, secret: string) =>
      `Paste the ${id} and ${secret} it shows`,
    ownStep1Dropbox: (app: string, console: string, access: string, full: string) =>
      `In the ${app} ${console}, create an app with ${access} and ${full}`,
    ownStep2Dropbox: (_app: string, field: string) => `Add this address to its ${field}`,
    ownStep3Dropbox: (_app: string, id: string, secret: string) =>
      `Tick the permissions the agent needs, then paste its ${id} and ${secret}`,

    // A wanted service that is not offered: why, then what works instead.
    asideSalesforce: (app: string) =>
      `${app}’s server needs an app your admin sets up, with paid credits`,
    asideZoom: (app: string) => `${app}’s pages do not say its server can return to this computer`,
    asideXero: (app: string) =>
      `An app of your own reaches only ${app}’s demo company unless its developer plan is paid`,
    asideMailchimp: (app: string) => `${app}’s pages give no address for its server`,
    asideInstagram: (app: string, maker: string) =>
      `${maker}’s terms forbid automated use of ${app}`,
    asideFacebookPages: (app: string, maker: string) =>
      `${maker}’s terms forbid automated use of ${app}`,
    asideTiktokAds: (_app: string, maker: string) =>
      `${maker}’s terms forbid automated use without its written approval`,
    asideLinkedinAds: (_app: string, maker: string) =>
      `${maker}’s terms forbid bots and automated access`,
    asideYoutube: (app: string) => `${app}’s terms forbid access by automated means`,
    asideWhatsappBusiness: (app: string, maker: string) =>
      `${app} has a server only for developers building on ${maker}’s business platform`,
    asideSquare: (app: string) => `${app}’s server lets in only apps it approves`,
    asideInstead: (names: string) => `What works instead: ${names}`,
    asideNone: 'Nothing here replaces it yet',
    asideNot: (app: string) => `${app} is not offered`,

    // A store, through the app's own connector: steps in the service's words, then its fields.
    storeStep1: (app: string, place: string, create: string) =>
      `In ${app}’s ${place}, choose “${create}” and name the app`,
    storeStep2: (_app: string, scopes: string, release: string) =>
      `In its ${scopes}, add the ones below, then choose “${release}”`,
    storeStep3: (_app: string, install: string) => `Choose “${install}” and pick your store`,
    storeStep4: (_app: string, settings: string, id: string, secret: string) =>
      `Paste its ${id} and ${secret} from its ${settings} below`,
    storeCopy: 'Copy the scopes',
    storeCustomers: (requests: string) =>
      `For customers, also ask for customer data in its ${requests}`,
    storeFulfil: (app: string, scope: string) =>
      `Fulfilling orders needs ${scope}, which ${app} may have to approve first`,
    storeAddress: 'Store address',
    storeAddressHint: 'Its myshopify.com address, or its admin page',
    storeAddressWrong: 'Paste the store’s myshopify.com address',
    storeUseToken: 'Use an older app’s token instead',
    storeUseClient: 'Use a client ID and secret instead',
    storeTokenHint: 'An app made in the store’s admin before 2026 shows it once',
    storeChecking: 'Checking the store…',
    storeRefusedLine: 'The store no longer lets the app in',
    storeNoStore: (domain: string) => `No store answers at ${domain}`,
    storeRefused: (token: string) => `The store refused this ${token}`,
    storeUnknownClient: (app: string, id: string) => `${app} knows no app with this ${id}`,
    storeWrongSecret: (app: string, secret: string) => `${app} refused this ${secret}`,
    storeNotInstalled: 'The app is not installed on this store yet',
    storeOtherOrg:
      'The app and the store are in two organizations. Make the app where the store is.',
    storeNoScope: 'The app may use none of what agents would. Add the scopes above.',
    storeBusy: (app: string) => `${app} asked to slow down. Try again in a minute.`,
    storeStorage: 'It could not be stored safely. Nothing was kept.',
    storeChangeAddress: 'Change the address',

    // A mailbox, through the app's own connector: an app password the person makes for it.
    mailStep1: (maker: string) => `Turn on 2-step verification in your ${maker} account`,
    mailStep2: (maker: string) => `Create an app password on ${maker}’s page and copy it`,
    mailStep3: (app: string) => `Enter your ${app} address and that app password below`,
    mailOpenTwoStep: 'Open 2-step verification',
    mailOpenPasswords: 'Open app passwords',
    mailAddress: (app: string) => `${app} address`,
    mailPassword: 'App password',
    mailAddressWrong: (app: string) => `Enter your whole ${app} address`,
    mailPasswordMissing: 'Paste the app password',
    mailRefused: (app: string) => `${app} did not take this address and app password`,
    mailAppPassword: (app: string) =>
      `${app} wants an app password here, not your account’s password`,
    mailImapOff: (app: string) => `${app} does not let mail programs into this account`,
    mailWebLogin: (app: string) => `${app} asks you to sign in on its website first`,
    mailBusy: (app: string) => `${app} has too many connections open. Try again in a minute.`,
    mailUnreachable: (app: string) => `${app} did not answer. Try again.`,
    mailChecking: 'Signing in…',
    mailRefusedLine: (app: string) => `${app} no longer takes this app password`,
    mailNew: 'New app password',
    mailOwnApp: (app: string) => `Use an app you register with ${app} instead`,
    mailUsePassword: 'Use an app password instead',

    // The key field.
    useKey: 'Use a key instead',
    useSignIn: 'Sign in instead',
    key: 'Key',
    keyPaste: 'Paste the key',
    keyMake: (service: string) => `Make a key on ${service}`,
    keyKept: 'Kept in the store Windows protects, and never shown again',
    keyNew: 'New key',
    keyChecking: 'Checking the key…',
    keyRefusedLine: 'The service no longer takes this key',
    keyFailedRefused: 'The service refused this key. Check it and its permissions.',
    keyFailedUnreachable: 'The server did not answer. Check the address and try again.',
    keyFailedTimeout: 'The server took too long to answer. Try again.',
    keyFailedStatus: (code: string) => `The server answered ${code}. Nothing was kept.`,
    keyFailedProtocol: 'The server did not answer as a tool server. Check the address.',
    keyFailedStorage: 'The key could not be stored safely. Nothing was kept.',

    // The narrowest key to make, per service.
    keySemrush: 'Your account’s API key: its calls spend API units',
    keyBrevo: 'An MCP server key from your API keys page',
    keyApollo: 'A master key: scoped keys are refused',
    keyNeon: 'A key for one project, or a personal key if you are not an admin',
    keyExa: 'An API key from your dashboard',
    keyApify: 'An API token from your console',
    keyStripe: 'An agent key with only the permissions the agent needs',
    keyResend: 'Sending access for one domain, if the agent only sends',
    keyLinear: 'A read-only key, if the agent only reads',
    keyCloudflare: 'A token with only the permissions the agent needs',
    keyHuggingface: 'A fine-grained token, read-only if the agent only reads',
    keyGithub: 'A fine-grained token for only the repositories the agent needs',
    keyRender: 'An API key from your account settings',
    keySmartsheet: 'An API access token: it acts as you',
    keyX: 'Your X app’s key, which can only read',
    keyAddress: 'The key the server’s owner gave you',

    // Who uses an app.
    useWith: 'Use it with',
    usedBy: (count: number) =>
      count === 0 ? 'No agent uses it' : count === 1 ? '1 agent' : `${count} agents`,
    useNeedsAgent: 'Create an agent first',
    onlySwitchedOn:
      'Only the apps switched on here reach this agent, and free models do best with few',
    signInSite: 'Sign in to a site',
    signedInShort: 'Signed in',

    // Any server, by its address.
    anyServer: 'Any server',
    anyServerLine: 'Connect a tool server by its address',
    anyHow: 'How it connects',
    anySignIn: 'Sign-in',
    anyOwn: 'The server’s sign-in',
    anyKey: 'A key',
    anyNone: 'None',
    anyHeaders: 'Headers',
    anyConnect: 'Connect',

    // What each listed service lets an agent do.
    lineGoogleAds: 'Campaigns, budgets and reports',
    lineGoogleAnalytics: 'Traffic reports and account settings',
    lineSearchConsole: 'Search traffic, indexing and site checks',
    lineKlaviyo: 'Profiles, lists, campaigns, flows and reports',
    lineSemrush: 'Keyword, domain and backlink research',
    lineSimilarweb: 'Traffic and market data for sites and apps',
    lineBrevo: 'Contacts, lists, campaigns and sent email',
    lineCustomerio: 'People, segments, campaigns and messages',
    lineKit: 'Subscribers, sequences, broadcasts and tags',
    lineBuffer: 'Channels, drafts and scheduled posts',
    lineApollo: 'Prospects, contacts and sequences',
    lineClose: 'Leads, contacts, opportunities and activities',
    lineAttio: 'Customer records, lists, notes and tasks',
    linePipedrive: 'Deals, people and activities',
    lineMetaAds: 'Campaigns, ad sets, ads and their reports',
    lineHubspot: 'Contacts, deals, tickets and marketing',
    lineSupabase: 'Query databases, run migrations, manage functions',
    lineNeon: 'Projects, branches, queries and migrations',
    linePrisma: 'Databases, backups and schema',
    linePlanetscale: 'Databases, branches, queries and insights',
    lineAirtable: 'Search records, create and update them',
    lineExa: 'Web search, page contents and research',
    lineFirecrawl: 'Scrape, crawl and search the web',
    lineApify: 'Run scrapers and automations, read their data',
    lineGoogleDrive: 'Files, documents and spreadsheets',
    lineGoogleSheets: 'Read and edit spreadsheets',
    lineDropbox: 'Files and folders',
    lineBox: 'Files, folders and their AI answers',
    lineStripe: 'Read and change payments, customers and products',
    linePaypal: 'Invoices, orders, disputes and subscriptions',
    lineMercadopago: 'Payments, notifications and integration checks',
    lineWix: 'Sites, stores, bookings and content',
    lineRazorpay: 'Payments, orders, refunds and settlements',
    lineMercadolibre: 'Listings, questions and sales',
    lineTiendanube: 'Products, orders and customers',
    lineShopify:
      'Read orders, products, customers and stock, change prices and stock, fulfil orders',
    lineQuickbooks: 'Invoices, expenses and reports',
    lineXero: 'Invoices, contacts, accounts and reports',
    lineGmail: 'Read, write and sort mail',
    lineFastmail: 'Mail, calendars and contacts',
    lineGoogleCalendar: 'Events, invitations and free time',
    lineOutlook: 'Mail and calendar',
    lineTeams: 'Chats, channels and meetings',
    lineSlack: 'Search, read and send messages',
    lineWhatsapp: 'Read chats; each message sent asks you first',
    lineDiscord: 'Read servers and chats; each message sent asks you first',
    lineZoom: 'Meetings, recordings and summaries',
    lineIntercom: 'Search conversations and contacts, write notes',
    lineResend: 'Sent email, domains and audiences',
    lineZendesk: 'Tickets, customers and help articles',
    lineFreshdesk: 'Tickets, contacts and replies',
    lineHelpscout: 'Conversations, customers and replies',
    lineLinear: 'Find, create and update issues and projects',
    lineNotion: 'Search, write and edit pages and databases',
    lineAsana: 'Tasks, projects and goals',
    lineAtlassian: 'Issues, boards and wiki pages',
    lineMonday: 'Boards, items, updates and docs',
    lineClickup: 'Tasks, docs, comments and time',
    lineTodoist: 'Read, add, edit and complete tasks',
    lineMiro: 'Read boards and create on them',
    lineSmartsheet: 'Sheets, rows and reports',
    lineCalendly: 'Event types, bookings and availability',
    lineWebflow: 'Sites, pages and content collections',
    lineJotform: 'Forms and their submissions',
    lineTypeform: 'Forms, responses and insights',
    lineFireflies: 'Meeting transcripts, summaries and search',
    lineGranola: 'Meeting notes and transcripts',
    lineFigma: 'Designs, comments and prototypes',
    lineGithub: 'Repositories, issues, pull requests and code search',
    lineGitlab: 'Projects, issues, merge requests and pipelines',
    lineNetlify: 'Sites, deploys, environment and forms',
    lineCloudflare: 'Workers, domains, storage and logs',
    lineRender: 'Services, deploys, logs and databases',
    lineSentry: 'Search errors and issues, and triage them',
    linePosthog: 'Analytics, feature flags and experiments',
    lineAmplitude: 'Charts, dashboards and experiments',
    lineMixpanel: 'Reports, events and funnels',
    linePostman: 'Collections, workspaces and mock servers',
    lineHuggingface: 'Search models, datasets, demo apps and papers',
    lineGrafana: 'Dashboards, queries and alerts',
    lineDatadog: 'Logs, metrics, monitors and incidents',
    lineClerk: 'Users, organizations and sessions',
    lineContext7: 'Current documentation for libraries',
    lineVercel: 'Projects, deployments and logs',
    lineX: 'Search and read posts, users and trends',
    lineZapier: 'Run actions in thousands of connected apps',
    lineMake: 'Run, read and edit scenarios',
    lineComposio: 'Run actions in many connected apps',
  },
  es: {
    groupMarketing: 'Marketing y ventas',
    groupData: 'Datos y web',
    groupMoney: 'Pagos y tiendas',
    groupMessages: 'Correo y mensajes',
    groupWork: 'Trabajo y proyectos',
    groupSoftware: 'Desarrollo',
    groupHubs: 'Automatización',

    waySignIn: (app: string) => `El servidor de ${app}, con el inicio de sesión de la cuenta`,
    wayKey: (app: string) => `El servidor de ${app}, con una clave`,
    waySignInOrKey: (app: string) =>
      `El servidor de ${app}, con el inicio de sesión de la cuenta o una clave`,
    wayOwnApp: (app: string) =>
      `El servidor de ${app}, con una aplicación propia registrada en ${app}`,
    wayBrowser: 'En el navegador de un agente, con la sesión de la cuenta',
    wayStore: (app: string) => `La API de ${app}, con una app que se crea para la tienda`,
    wayMail: (app: string) =>
      `Los servidores de correo de ${app}, con una contraseña de aplicación`,
    browserWhat: (agent: string, app: string) =>
      `${agent} usa ${app} en su propio navegador, con la sesión de la cuenta`,
    browserWhatMany: (app: string) =>
      `Un agente usa ${app} en su propio navegador, con la sesión de la cuenta`,
    browserNeedsAgent: 'Hace falta crear un agente: la sesión queda en su computadora',
    signInOn: (agent: string) => `Iniciar sesión en la computadora de ${agent}`,
    browserAlso: 'O en el navegador de un agente',

    ownSteps: 'Una sola vez',
    ownSecretKept:
      'El secreto se guarda en el almacén que protege Windows y no se vuelve a mostrar',
    ownMissing: (field: string) => `Falta pegar: ${field}`,
    ownCopy: 'Copiar la dirección',
    ownOpen: (host: string) => `Abrir ${host}`,
    ownStep1MetaAds: (_app: string, place: string, useCase: string) =>
      `En ${place}, crear una app con el caso de uso «${useCase}»`,
    ownStep2MetaAds: (_app: string, field: string) =>
      `Agregar esta dirección a sus ${field} y dejar la app en modo de desarrollo`,
    ownStep3MetaAds: (_app: string, id: string) => `Pegar su ${id} abajo`,
    ownStep1Hubspot: (app: string, menu: string, page: string) =>
      `En la cuenta de ${app}, abrir ${menu} › ${page} y crear un conector`,
    ownStep2Hubspot: (_app: string, field: string) => `Usar esta dirección como su ${field}`,
    ownStep3Hubspot: (_app: string, id: string, secret: string) =>
      `Marcar los permisos que el agente necesita y pegar su ${id} y su ${secret}`,
    ownStep1Google: (app: string) =>
      `Seguir la configuración personal de ${app} para sus servidores de herramientas: activa lo que necesitan, y la app no necesita revisión`,
    ownStep2Google: (_app: string, type: string) =>
      `Elegir ${type} como tipo de cliente: vuelve a este equipo sin agregar ninguna dirección`,
    ownStep3Google: (_app: string, box: string, id: string, secret: string) =>
      `Dejar marcado «${box}» y pegar su ${id} y su ${secret}`,
    ownStep1Slack: (app: string) =>
      `En la página de aplicaciones de ${app}, crear una app en el espacio de trabajo propio`,
    ownStep2Slack: (_app: string, field: string, pkce: string) =>
      `Agregar esta dirección a sus ${field} y activar ${pkce}`,
    ownStep3Slack: (_app: string, id: string) =>
      `Agregar los permisos de usuario que el agente necesita, instalar la app en el espacio de trabajo y pegar su ${id}`,
    ownStep1Asana: (app: string, type: string) =>
      `En la consola de desarrollo de ${app}, crear una app del tipo ${type}`,
    ownStep2Asana: (_app: string, field: string) => `Agregar esta dirección a sus ${field}`,
    ownStep3Asana: (_app: string, section: string, id: string, secret: string) =>
      `En ${section}, elegir el espacio de trabajo y pegar su ${id} y su ${secret}`,
    ownStep1Box: (_app: string, a: string, b: string, c: string, plan: string) =>
      `Quien administra la cuenta abre ${a} › ${b} › ${c} y agrega credenciales. Hace falta una cuenta ${plan}.`,
    ownStep2Box: () => 'Poner esta dirección como su dirección de redirección',
    ownStep3Box: (_app: string, id: string, secret: string) =>
      `Pegar el ${id} y el ${secret} que muestra`,
    ownStep1Dropbox: (app: string, console: string, access: string, full: string) =>
      `En la ${console} de ${app}, crear una app con ${access} y ${full}`,
    ownStep2Dropbox: (_app: string, field: string) => `Agregar esta dirección a sus ${field}`,
    ownStep3Dropbox: (_app: string, id: string, secret: string) =>
      `Marcar los permisos que el agente necesita y pegar su ${id} y su ${secret}`,

    asideSalesforce: (app: string) =>
      `El servidor de ${app} necesita una app que configura quien administra la cuenta, con créditos pagos`,
    asideZoom: (app: string) =>
      `Las páginas de ${app} no dicen que su servidor pueda volver a este equipo`,
    asideXero: (app: string) =>
      `Una app propia solo llega a la empresa de demostración de ${app} si su plan de desarrollo no es pago`,
    asideMailchimp: (app: string) => `Las páginas de ${app} no dan la dirección de su servidor`,
    asideInstagram: (app: string, maker: string) =>
      `Los términos de ${maker} prohíben el uso automatizado de ${app}`,
    asideFacebookPages: (app: string, maker: string) =>
      `Los términos de ${maker} prohíben el uso automatizado de ${app}`,
    asideTiktokAds: (_app: string, maker: string) =>
      `Los términos de ${maker} prohíben el uso automatizado sin su aprobación por escrito`,
    asideLinkedinAds: (_app: string, maker: string) =>
      `Los términos de ${maker} prohíben los bots y el acceso automatizado`,
    asideYoutube: (app: string) =>
      `Los términos de ${app} prohíben el acceso por medios automatizados`,
    asideWhatsappBusiness: (app: string, maker: string) =>
      `${app} tiene un servidor solo para quien desarrolla sobre la plataforma de negocios de ${maker}`,
    asideSquare: (app: string) => `El servidor de ${app} solo deja entrar apps que aprueba`,
    asideInstead: (names: string) => `Lo que sirve en su lugar: ${names}`,
    asideNone: 'Nada lo reemplaza aquí por ahora',
    asideNot: (app: string) => `${app} no está disponible`,

    storeStep1: (app: string, place: string, create: string) =>
      `En el ${place} de ${app}, elegir «${create}» y ponerle nombre a la app`,
    storeStep2: (_app: string, scopes: string, release: string) =>
      `En sus ${scopes}, agregar los de abajo y elegir «${release}»`,
    storeStep3: (_app: string, install: string) => `Elegir «${install}» y la tienda`,
    storeStep4: (_app: string, settings: string, id: string, secret: string) =>
      `Pegar abajo su ${id} y su ${secret}, que están en ${settings}`,
    storeCopy: 'Copiar los permisos',
    storeCustomers: (requests: string) =>
      `Para los clientes, pedir también los datos de clientes en sus ${requests}`,
    storeFulfil: (app: string, scope: string) =>
      `Preparar pedidos necesita ${scope}, que ${app} quizá deba aprobar antes`,
    storeAddress: 'Dirección de la tienda',
    storeAddressHint: 'Su dirección myshopify.com, o la página de su administración',
    storeAddressWrong: 'Falta la dirección myshopify.com de la tienda',
    storeUseToken: 'Usar el token de una app anterior',
    storeUseClient: 'Usar un client ID y su secreto',
    storeTokenHint:
      'Una app creada en la administración de la tienda antes de 2026 lo muestra una vez',
    storeChecking: 'Comprobando la tienda…',
    storeRefusedLine: 'La tienda ya no deja entrar a la app',
    storeNoStore: (domain: string) => `Ninguna tienda responde en ${domain}`,
    storeRefused: (token: string) => `La tienda rechazó este ${token}`,
    storeUnknownClient: (app: string, id: string) => `${app} no conoce ninguna app con este ${id}`,
    storeWrongSecret: (app: string, secret: string) => `${app} rechazó este ${secret}`,
    storeNotInstalled: 'La app todavía no está instalada en esta tienda',
    storeOtherOrg:
      'La app y la tienda están en dos organizaciones. La app se crea donde está la tienda.',
    storeNoScope:
      'La app no puede usar nada de lo que usarían los agentes. Faltan los permisos de arriba.',
    storeBusy: (app: string) => `${app} pidió ir más despacio. Se puede reintentar en un minuto.`,
    storeStorage: 'No se pudo guardar de forma segura. No se guardó nada.',
    storeChangeAddress: 'Cambiar la dirección',

    mailStep1: (maker: string) => `Activar la verificación en dos pasos en la cuenta de ${maker}`,
    mailStep2: (maker: string) =>
      `Crear una contraseña de aplicación en la página de ${maker} y copiarla`,
    mailStep3: (app: string) =>
      `Escribir abajo la dirección de ${app} y esa contraseña de aplicación`,
    mailOpenTwoStep: 'Abrir la verificación en dos pasos',
    mailOpenPasswords: 'Abrir las contraseñas de aplicación',
    mailAddress: (app: string) => `Dirección de ${app}`,
    mailPassword: 'Contraseña de aplicación',
    mailAddressWrong: (app: string) => `Falta la dirección completa de ${app}`,
    mailPasswordMissing: 'Falta pegar la contraseña de aplicación',
    mailRefused: (app: string) => `${app} no aceptó esta dirección y contraseña de aplicación`,
    mailAppPassword: (app: string) =>
      `${app} pide una contraseña de aplicación, no la contraseña de la cuenta`,
    mailImapOff: (app: string) => `${app} no deja entrar programas de correo en esta cuenta`,
    mailWebLogin: (app: string) => `${app} pide iniciar sesión antes en su sitio web`,
    mailBusy: (app: string) =>
      `${app} tiene demasiadas conexiones abiertas. Se puede reintentar en un minuto.`,
    mailUnreachable: (app: string) => `${app} no respondió. Se puede reintentar.`,
    mailChecking: 'Iniciando sesión…',
    mailRefusedLine: (app: string) => `${app} ya no acepta esta contraseña de aplicación`,
    mailNew: 'Nueva contraseña de aplicación',
    mailOwnApp: (app: string) => `Usar una aplicación propia registrada en ${app}`,
    mailUsePassword: 'Usar una contraseña de aplicación',

    useKey: 'Usar una clave',
    useSignIn: 'Iniciar sesión con la cuenta',
    key: 'Clave',
    keyPaste: 'Pegar la clave',
    keyMake: (service: string) => `Crear una clave en ${service}`,
    keyKept: 'Se guarda en el almacén que protege Windows y no se vuelve a mostrar',
    keyNew: 'Nueva clave',
    keyChecking: 'Verificando la clave…',
    keyRefusedLine: 'El servicio ya no acepta esta clave',
    keyFailedRefused: 'El servicio rechazó esta clave. Revisar la clave y sus permisos.',
    keyFailedUnreachable: 'El servidor no respondió. Revisar la dirección y reintentar.',
    keyFailedTimeout: 'El servidor tardó demasiado en responder. Reintentar.',
    keyFailedStatus: (code: string) => `El servidor respondió ${code}. No se guardó nada.`,
    keyFailedProtocol:
      'El servidor no respondió como un servidor de herramientas. Revisar la dirección.',
    keyFailedStorage: 'No se pudo guardar la clave de forma segura. No se guardó nada.',

    keySemrush: 'La clave de API de la cuenta: sus llamadas gastan unidades de API',
    keyBrevo: 'Una clave de servidor MCP, de la página de claves de API',
    keyApollo: 'Una clave maestra: las claves con alcance se rechazan',
    keyNeon: 'Una clave de un solo proyecto, o una personal si no es la cuenta administradora',
    keyExa: 'Una clave de API del panel',
    keyApify: 'Un token de API de la consola',
    keyStripe: 'Una clave de agente con solo los permisos que el agente necesita',
    keyResend: 'Acceso de envío para un dominio, si el agente solo envía',
    keyLinear: 'Una clave de solo lectura, si el agente solo lee',
    keyCloudflare: 'Un token con solo los permisos que el agente necesita',
    keyHuggingface: 'Un token detallado, de solo lectura si el agente solo lee',
    keyGithub: 'Un token detallado solo para los repositorios que el agente necesita',
    keyRender: 'Una clave de API de la configuración de la cuenta',
    keySmartsheet: 'Un token de acceso a la API: actúa como la cuenta',
    keyX: 'La clave de la app de X, que solo puede leer',
    keyAddress: 'La clave que dio quien administra el servidor',

    useWith: 'Usarla con',
    usedBy: (count: number) =>
      count === 0 ? 'Ningún agente la usa' : count === 1 ? '1 agente' : `${count} agentes`,
    useNeedsAgent: 'Hace falta crear un agente',
    onlySwitchedOn:
      'Solo las aplicaciones activadas aquí llegan a este agente, y los modelos gratuitos rinden mejor con pocas',
    signInSite: 'Iniciar sesión en un sitio',
    signedInShort: 'Sesión iniciada',

    anyServer: 'Cualquier servidor',
    anyServerLine: 'Conectar un servidor de herramientas por su dirección',
    anyHow: 'Cómo se conecta',
    anySignIn: 'Inicio de sesión',
    anyOwn: 'El inicio de sesión del servidor',
    anyKey: 'Una clave',
    anyNone: 'Ninguno',
    anyHeaders: 'Encabezados',
    anyConnect: 'Conectar',

    lineGoogleAds: 'Campañas, presupuestos e informes',
    lineGoogleAnalytics: 'Informes de tráfico y configuración de la cuenta',
    lineSearchConsole: 'Tráfico de búsqueda, indexación y revisiones del sitio',
    lineKlaviyo: 'Perfiles, listas, campañas, flujos e informes',
    lineSemrush: 'Investigación de palabras clave, dominios y enlaces',
    lineSimilarweb: 'Datos de tráfico y de mercado de sitios y aplicaciones',
    lineBrevo: 'Contactos, listas, campañas y correo enviado',
    lineCustomerio: 'Personas, segmentos, campañas y mensajes',
    lineKit: 'Suscriptores, secuencias, difusiones y etiquetas',
    lineBuffer: 'Canales, borradores y publicaciones programadas',
    lineApollo: 'Prospectos, contactos y secuencias',
    lineClose: 'Clientes potenciales, contactos, oportunidades y actividades',
    lineAttio: 'Registros de clientes, listas, notas y tareas',
    linePipedrive: 'Tratos, personas y actividades',
    lineMetaAds: 'Campañas, conjuntos de anuncios, anuncios y sus informes',
    lineHubspot: 'Contactos, tratos, tickets y marketing',
    lineSupabase: 'Consultar bases de datos, ejecutar migraciones, administrar funciones',
    lineNeon: 'Proyectos, ramas, consultas y migraciones',
    linePrisma: 'Bases de datos, copias de seguridad y esquema',
    linePlanetscale: 'Bases de datos, ramas, consultas y análisis',
    lineAirtable: 'Buscar registros, crearlos y actualizarlos',
    lineExa: 'Búsqueda web, contenido de páginas e investigación',
    lineFirecrawl: 'Extraer, recorrer y buscar en la web',
    lineApify: 'Ejecutar extractores y automatizaciones, leer sus datos',
    lineGoogleDrive: 'Archivos, documentos y hojas de cálculo',
    lineGoogleSheets: 'Leer y editar hojas de cálculo',
    lineDropbox: 'Archivos y carpetas',
    lineBox: 'Archivos, carpetas y sus respuestas con IA',
    lineStripe: 'Leer y cambiar pagos, clientes y productos',
    linePaypal: 'Facturas, pedidos, disputas y suscripciones',
    lineMercadopago: 'Pagos, notificaciones y revisiones de la integración',
    lineWix: 'Sitios, tiendas, reservas y contenido',
    lineRazorpay: 'Pagos, pedidos, reembolsos y liquidaciones',
    lineMercadolibre: 'Publicaciones, preguntas y ventas',
    lineTiendanube: 'Productos, pedidos y clientes',
    lineShopify:
      'Leer pedidos, productos, clientes e inventario, cambiar precios e inventario, preparar pedidos',
    lineQuickbooks: 'Facturas, gastos e informes',
    lineXero: 'Facturas, contactos, cuentas e informes',
    lineGmail: 'Leer, escribir y ordenar correo',
    lineFastmail: 'Correo, calendarios y contactos',
    lineGoogleCalendar: 'Eventos, invitaciones y horarios libres',
    lineOutlook: 'Correo y calendario',
    lineTeams: 'Chats, canales y reuniones',
    lineSlack: 'Buscar, leer y enviar mensajes',
    lineWhatsapp: 'Leer chats; cada mensaje que se envía se pregunta antes',
    lineDiscord: 'Leer servidores y chats; cada mensaje que se envía se pregunta antes',
    lineZoom: 'Reuniones, grabaciones y resúmenes',
    lineIntercom: 'Buscar conversaciones y contactos, escribir notas',
    lineResend: 'Correo enviado, dominios y audiencias',
    lineZendesk: 'Tickets, clientes y artículos de ayuda',
    lineFreshdesk: 'Tickets, contactos y respuestas',
    lineHelpscout: 'Conversaciones, clientes y respuestas',
    lineLinear: 'Buscar, crear y actualizar incidencias y proyectos',
    lineNotion: 'Buscar, escribir y editar páginas y bases de datos',
    lineAsana: 'Tareas, proyectos y objetivos',
    lineAtlassian: 'Incidencias, tableros y páginas de wiki',
    lineMonday: 'Tableros, elementos, novedades y documentos',
    lineClickup: 'Tareas, documentos, comentarios y tiempo',
    lineTodoist: 'Leer, agregar, editar y completar tareas',
    lineMiro: 'Leer tableros y crear en ellos',
    lineSmartsheet: 'Hojas, filas e informes',
    lineCalendly: 'Tipos de evento, reservas y disponibilidad',
    lineWebflow: 'Sitios, páginas y colecciones de contenido',
    lineJotform: 'Formularios y sus envíos',
    lineTypeform: 'Formularios, respuestas y análisis',
    lineFireflies: 'Transcripciones de reuniones, resúmenes y búsqueda',
    lineGranola: 'Notas y transcripciones de reuniones',
    lineFigma: 'Diseños, comentarios y prototipos',
    lineGithub: 'Repositorios, incidencias, pull requests y búsqueda de código',
    lineGitlab: 'Proyectos, incidencias, solicitudes de fusión y pipelines',
    lineNetlify: 'Sitios, despliegues, entorno y formularios',
    lineCloudflare: 'Workers, dominios, almacenamiento y registros',
    lineRender: 'Servicios, despliegues, registros y bases de datos',
    lineSentry: 'Buscar errores e incidencias, y clasificarlos',
    linePosthog: 'Analítica, banderas de funciones y experimentos',
    lineAmplitude: 'Gráficos, paneles y experimentos',
    lineMixpanel: 'Informes, eventos y embudos',
    linePostman: 'Colecciones, espacios de trabajo y servidores simulados',
    lineHuggingface: 'Buscar modelos, conjuntos de datos, demos y artículos',
    lineGrafana: 'Paneles, consultas y alertas',
    lineDatadog: 'Registros, métricas, monitores e incidentes',
    lineClerk: 'Usuarios, organizaciones y sesiones',
    lineContext7: 'Documentación actual de bibliotecas',
    lineVercel: 'Proyectos, despliegues y registros',
    lineX: 'Buscar y leer publicaciones, usuarios y tendencias',
    lineZapier: 'Ejecutar acciones en miles de aplicaciones conectadas',
    lineMake: 'Ejecutar, leer y editar escenarios',
    lineComposio: 'Ejecutar acciones en muchas aplicaciones conectadas',
  },
});

export type EntryStrings = (typeof entryStrings)['en'];
