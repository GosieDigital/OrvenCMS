/**
 * Word banks for the demo dataset. Two workspaces: a hospitality group's editorial journal and
 * the OrvenCMS developer docs. Everything here is invented sample text, labelled as such in the
 * UI ("local demo data").
 */

export const JOURNAL = {
  workspace: {
    id: 'ws_journal',
    slug: 'harbour-hearth',
    name: 'Harbour & Hearth',
    description:
      'Editorial journal of a small coastal restaurant group: kitchens, producers, menus.',
  },
  categories: [
    ['Kitchen', 'Techniques, prep lists and the work behind each plate.'],
    ['Producers', 'The farms, fishers and makers who supply the kitchens.'],
    ['Wine & drinks', 'Cellar notes, pairings and the bar programme.'],
    ['Seasonal menus', 'What changes on the menu, and why.'],
    ['Hospitality', 'Service, rooms and the people on the floor.'],
    ['Travel', 'Coastal towns, markets and where the team eats on days off.'],
    ['Events', 'Suppers, collaborations and festivals.'],
    ['Behind the pass', 'Staff stories from the kitchens and the bakery.'],
  ],
  tags: [
    'sourdough',
    'fermentation',
    'seafood',
    'natural wine',
    'zero waste',
    'vegetarian',
    'pastry',
    'coffee',
    'foraging',
    'coastal',
    'wine pairing',
    'preserving',
    'open fire',
    'staff stories',
    'sustainability',
    'cocktails',
    'breakfast',
    'bakery',
    'cheese',
    'tasting menu',
    'private dining',
    'heritage grains',
  ],
  ingredients: [
    'mussels',
    'sea buckthorn',
    'rhubarb',
    'wild garlic',
    'brown crab',
    'kohlrabi',
    'quince',
    'heritage barley',
    'smoked eel',
    'samphire',
    'blood orange',
    'celeriac',
    'damsons',
    'hispi cabbage',
    'cultured butter',
    'native oysters',
    'chanterelles',
    'beetroot',
    'turbot',
    'gooseberries',
    'parsnips',
    'lovage',
    'mackerel',
    'Jerusalem artichokes',
    'cider apples',
    'spelt',
    'cobnuts',
    'sloes',
    'razor clams',
    'sea kale',
  ],
  producers: [
    'Gull Rock Farm',
    'the Mersea oyster beds',
    'Tide Mill Dairy',
    'Holloway Orchard',
    'the Saltmarsh Growers',
    'Long Barn Mill',
    'Fernhill Smokehouse',
    'the Quay boats',
    'Brackenbury Vineyard',
    'Wren Lane Bakery',
  ],
  places: [
    'harbour kitchen',
    'bakery',
    'smokehouse',
    'cellar',
    'market garden',
    'fish market',
    'pastry section',
  ],
  roles: [
    'head baker',
    'sous chef',
    'sommelier',
    'kitchen porter',
    'front-of-house lead',
    'pastry chef',
    'forager',
  ],
  dishes: [
    'mussels in cider and lovage',
    'brown crab on dripping toast',
    'rhubarb and custard tart',
    'smoked eel with beetroot',
    'barley risotto with chanterelles',
    'turbot on the bone',
    'quince and cobnut crumble',
    'hispi cabbage with anchovy butter',
    'mackerel with gooseberry',
    'celeriac baked in salt',
    'sourdough with cultured butter',
    'damson ripple ice cream',
  ],
  wines: [
    'an orange wine from the Loire',
    'English sparkling',
    'a cool-climate Pinot Noir',
    'perry',
    'a dry Riesling',
    'fino sherry',
  ],
  seasons: ['Spring', 'Summer', 'Autumn', 'Winter'],
  venues: ['The Quay', 'Hearth Bakery', 'Saltings', 'the Cellar Bar'],
} as const;

export const DOCS = {
  workspace: {
    id: 'ws_docs',
    slug: 'orven-docs',
    name: 'Orven Docs',
    description: 'Developer documentation and release notes for OrvenCMS.',
  },
  categories: [
    ['Getting started', 'Install, configure and run OrvenCMS.'],
    ['Content modelling', 'Content types, fields, components and blocks.'],
    ['Delivery API', 'Reading published content from any frontend.'],
    ['Integrations', 'Frameworks, webhooks and plugins.'],
    ['Operations', 'Deployment, backups and observability.'],
    ['Release notes', 'What changed in each release.'],
  ],
  tags: [
    'api',
    'sdk',
    'webhooks',
    'docker',
    'postgres',
    'tenancy',
    'rbac',
    'openapi',
    'preview',
    'localization',
    'plugins',
    'migration',
    'performance',
    'security',
  ],
  topics: [
    'content types',
    'dynamic zones',
    'preview links',
    'delivery tokens',
    'webhooks',
    'locale fallbacks',
    'role-based access',
    'tenant isolation',
    'media storage',
    'schema migrations',
    'the TypeScript SDK',
    'OpenAPI clients',
    'draft and publish',
    'scheduled publishing',
    'plugin manifests',
    'backups',
    'health checks',
    'rate limits',
  ],
  frameworks: ['Next.js', 'Nuxt', 'Astro', 'SvelteKit', 'TanStack Start', 'Remix'],
} as const;

export const PEOPLE = {
  users: [
    ['usr_local', 'Mara Lindqvist', 'mara@harbourhearth.example', 'Editor-in-chief', 'owner'],
    ['usr_tomas', 'Tomás Ferreira', 'tomas@harbourhearth.example', 'Managing editor', 'admin'],
    ['usr_aiko', 'Aiko Brennan', 'aiko@harbourhearth.example', 'Food writer', 'editor'],
    ['usr_kwame', 'Kwame Osei', 'kwame@harbourhearth.example', 'Drinks editor', 'editor'],
    ['usr_ines', 'Inès Moreau', 'ines@harbourhearth.example', 'Developer advocate', 'editor'],
    ['usr_rhys', 'Rhys Calloway', 'rhys@harbourhearth.example', 'Staff photographer', 'editor'],
    ['usr_priya', 'Priya Natarajan', 'priya@harbourhearth.example', 'Technical writer', 'editor'],
    ['usr_jonas', 'Jonas Weber', 'jonas@harbourhearth.example', 'Platform engineer', 'admin'],
    ['usr_lena', 'Lena Novak', 'lena@harbourhearth.example', 'Copy editor', 'viewer'],
    ['usr_sam', 'Sam Okafor', 'sam@harbourhearth.example', 'Marketing lead', 'viewer'],
  ],
  authors: [
    [
      'aut_mara',
      'Mara Lindqvist',
      'usr_local',
      'Edits the journal and writes about the coast she grew up on.',
    ],
    ['aut_tomas', 'Tomás Ferreira', 'usr_tomas', 'Runs the editorial calendar; former line cook.'],
    [
      'aut_aiko',
      'Aiko Brennan',
      'usr_aiko',
      'Writes about producers, fermentation and the bakery.',
    ],
    [
      'aut_kwame',
      'Kwame Osei',
      'usr_kwame',
      'Covers the cellar, the bar and low-intervention wine.',
    ],
    ['aut_ines', 'Inès Moreau', 'usr_ines', 'Writes guides for developers building on OrvenCMS.'],
    [
      'aut_rhys',
      'Rhys Calloway',
      'usr_rhys',
      'Photographs the kitchens and writes the odd caption-length essay.',
    ],
    [
      'aut_priya',
      'Priya Natarajan',
      'usr_priya',
      'Maintains the API reference and migration guides.',
    ],
    ['aut_guest_ellis', 'Ellis Harper', null, 'Guest contributor; a forager on the estuary.'],
    ['aut_guest_noor', 'Noor Haddad', null, 'Guest contributor; pastry chef and teacher.'],
  ],
} as const;

export const PARAGRAPHS = [
  'The first delivery arrives before six, when the harbour is still grey and the gulls have the quay to themselves. Everything that follows in the day depends on what comes off that van.',
  'We keep the list short on purpose. A shorter menu means each plate gets the attention it needs, and the kitchen can change course when the weather changes the catch.',
  'Most of the work happens the day before. Stocks reduce overnight, doughs prove slowly in the walk-in, and the pickles from last month are finally ready to open.',
  'There is no secret here, only repetition. The tenth batch is better than the first because someone wrote down what went wrong with the ninth.',
  'Our growers plant with the menu in mind, and we write the menu with their fields in mind. The conversation runs both ways and starts in January.',
  'Service is a performance with no rehearsal. The pass is where the kitchen and the floor meet, and where most small problems are caught before a guest ever notices.',
  'Waste is a design problem. Trim from one dish becomes the base of another; the bread that does not sell becomes the crumb, the croutons and, once, a rather good beer.',
  'The cellar is cold and quiet and smells faintly of cork. It is the one room in the building where nobody hurries.',
  'Guests ask for the recipe more than anything else. We are happy to share it, with the warning that the ingredients matter more than the method.',
  'Some ideas take a season to settle. This one took three, and two of those were spent getting the texture right.',
  'We measure everything by weight. Cups and spoons are fine at home, but a professional kitchen needs every batch to come out the same on a busy Saturday.',
  'Foraging is less romantic than it sounds: mostly mud, a good knife and knowing exactly which plants to leave alone.',
  'The team eats together at four, before the doors open. It is the only meal of the day nobody photographs.',
  "Every producer we work with is within a day's drive. It is a constraint we chose, and it shapes the menu more than any trend does.",
  'A good pairing does not match the dish; it gives it somewhere to go. Acidity, salt and texture matter more than the colour of the wine.',
  "When the weather turns, the menu turns with it. Richer sauces, longer braises and more of the cellar's darker bottles.",
] as const;

export const DOC_PARAGRAPHS = [
  'OrvenCMS separates authoring from delivery. Editors work in drafts; frontends read only what has been published, through a token that can never see unpublished content.',
  'Every request is scoped to a workspace. The server resolves the tenant before it touches the database, and a missing or foreign identifier returns a 404 rather than leaking existence.',
  'Content types are defined in code and validated with the same schemas that generate the OpenAPI document, so the reference and the runtime cannot drift apart.',
  'The SDK is a thin, typed wrapper around fetch. It works in Node, edge runtimes and the browser, and it never stores credentials on your behalf.',
  'Preview links are signed and short-lived. They let a frontend render a draft without exposing a long-lived token to the browser.',
  'Migrations are append-only once merged. If a change needs undoing, write a new migration that undoes it.',
  'Webhooks are delivered at least once. Make your handler idempotent by keying on the event identifier.',
  'Plugins run in the same process as the server and are not sandboxed. Install only plugins you would also be comfortable merging into your own codebase.',
  'Scheduled entries are promoted to published when their time arrives. The change is recorded in the activity log with the original scheduler as the actor.',
  'Rate limits apply per token. A 429 response includes a Retry-After header with the number of seconds to wait.',
] as const;

export const CODE_SAMPLES = [
  {
    lang: 'ts',
    code: `import { createOrvenClient } from '@orven/sdk';

const orven = createOrvenClient({
  baseUrl: process.env.ORVEN_API_URL!,
  token: process.env.ORVEN_DELIVERY_TOKEN,
});

const { data: entries } = await orven.content.list({ status: 'published', limit: 20 });`,
  },
  {
    lang: 'json',
    code: `{
  "id": "ent_01J9Z5",
  "type": "article",
  "title": "Brown crab on dripping toast",
  "status": "published",
  "publishedAt": "2026-10-04T09:30:00.000Z"
}`,
  },
  {
    lang: 'shell',
    code: `pnpm install
pnpm db:migrate
pnpm dev`,
  },
  {
    lang: 'ts',
    code: `export const article = defineContentType({
  name: 'article',
  fields: {
    title: field.text({ required: true, max: 160 }),
    body: field.markdown(),
    author: field.reference('author'),
  },
});`,
  },
  {
    lang: 'yaml',
    code: `services:
  orven:
    # Built from a checkout: docker build -f infrastructure/docker/Dockerfile -t orven-server:local .
    image: orven-server:local
    pull_policy: never
    environment:
      ORVEN_DEPLOYMENT_MODE: self-hosted
    ports:
      - "3000:3000"`,
  },
] as const;

export const MEDIA_SUBJECTS = [
  'Harbour at low water',
  'Bakery bench at dawn',
  'Oyster beds at Mersea',
  'Smokehouse racks',
  'Market garden rows',
  'Cellar shelves',
  'Pass during service',
  'Estuary in fog',
  'Orchard in blossom',
  'Fish market tally',
  'Dough proving',
  'Quay boats unloading',
  'Kitchen garden herbs',
  'Wine list proofs',
  'Saltmarsh at first light',
  'Staff supper',
  'Copper pans',
  'Bread crumb detail',
  'Tasting menu card',
  'Rooftop beehives',
] as const;

export const DOC_MEDIA_SUBJECTS = [
  'Architecture overview',
  'Tenancy diagram',
  'Delivery API flow',
  'Webhook retries',
  'Content model sketch',
  'Preview sequence',
  'Release timeline',
  'Deployment topology',
] as const;
