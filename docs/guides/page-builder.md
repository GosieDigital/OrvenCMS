# Page builder

This guide is for editors. It describes how pages are built in the OrvenCMS admin.

> **Status:** the content engine behind the page builder (blocks, templates, drafts, publishing,
> preview, validation) is _Fully implemented_. The admin page-builder screens are being built now;
> this guide describes the **intended workflow**. Details of the user interface may still change.

## Concepts

- A **page** is made of **blocks** stacked from top to bottom: a hero, a text section, featured
  dishes, opening hours, a gallery, a call to action, and more.
- A **template** decides which blocks a page may or must contain. When you create a page you pick
  a template; the page starts with the template's suggested blocks.
- Every page exists per **language**. Translations are linked to each other but are edited and
  published separately.
- You always edit a **draft**. Visitors see the **published** version until you publish again.

## Templates

| Template        | Use it for                       | Rules                                                                                           |
| --------------- | -------------------------------- | ----------------------------------------------------------------------------------------------- |
| Standard page   | Free pages (about us, imprint)   | Any blocks, up to 50                                                                            |
| Landing page    | Campaigns and promotions         | Must start with one hero; up to 30 blocks; full-width layout                                    |
| Location page   | One restaurant                   | Needs a location information block; starts with a (restaurant) hero; opening hours at most once |
| Brand home page | A brand with several restaurants | Needs a brand overview block; location selector at most once                                    |

## Building a page

1. **Create** a page: choose the template, language, title, URL slug and, if your role allows,
   whether it belongs to the whole organization, a brand or a single location.
2. **Add blocks** with the block picker. It opens as a drawer, groups blocks by category (Layout,
   Text, Media, Gastronomy, …) and shows only blocks the template allows. Blocks you are not
   allowed to add (some blocks need publishing rights) cannot be saved by you. **+ Add block**
   adds at the end; **+ Above** on a block inserts the new block right before it.
3. **Fill in fields** of each block. Required fields are marked; you can save a draft with empty
   required fields, but you cannot publish it.
4. **Reorder** blocks by drag and drop, or with the ↑ / ↓ buttons from the keyboard. **Duplicate** a block to reuse its settings, **remove** a
   block you no longer need, or **hide** it to keep it in the draft without showing it on the site.
5. **Link real data** instead of retyping it. Featured dishes, dish grids, opening hours and
   location information blocks let you pick dishes and locations. Images you upload from the page
   editor belong to the page's brand or location, so only people working there can use them. Prices, allergens, addresses
   and opening hours always come live from the menu and location data, so they never go out of
   date on your pages.
6. **SEO**: every page has an SEO section (meta title up to 70 characters, meta description up to
   160, social sharing image, canonical URL, "hide from search engines").
7. **Save** often. If someone else saved the same page in the meantime, you are asked to reload
   instead of overwriting their changes.
8. **Preview** opens your website with the current draft, including dishes that are not published
   yet. The preview link is personal and expires after a short time.
9. **Publish** when you are happy. Publishing checks the whole page: required fields, the
   template's required blocks and the first block. Problems are shown next to the affected block
   and field. Editors without publishing rights ask a manager to publish.

After publishing, you can keep editing the draft; visitors still see the published version.
**Unpublish** takes the page offline and keeps your draft. The **version history** lists every
published version; restoring one copies it into your draft, and you publish it again to make it
live.

## Good to know

- A published page that shows a dish which is still a draft simply leaves that dish out until the
  dish is published.
- If a block type is removed from the system (for example a plugin is uninstalled), the website
  skips that block. You have to remove it from the draft before you can save the page again.
- Rich text supports headings, paragraphs, quotes, lists, bold, italic, underline, code and links.
  Pasting HTML or scripts is not possible; links must start with `https://`, `http://`,
  `mailto:`, `tel:`, `/` or `#`.
- Images: JPEG, PNG, WebP, GIF or AVIF up to 10 MB (PDF for documents). SVG files are not accepted
  for security reasons. Add alt text for accessibility.

## Advanced JSON view

Developers and power users can open a read-and-edit JSON view of the page. It is a secondary tool
for troubleshooting and bulk edits, not the main editor. The same validation applies: unknown
fields, unknown blocks, unsafe links and oversized content are rejected on save.
