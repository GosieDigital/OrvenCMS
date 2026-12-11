import type { FieldDefinition } from '../engine/definitions.js';
import type { ContentModule } from '../engine/registry.js';

/**
 * The core content library: reusable components, generic page-builder blocks,
 * content types and page templates. Hospitality-specific blocks are registered
 * by the gastronomy module (`@orven/gastronomy`), plugins can add their own.
 */

const seoFields: FieldDefinition[] = [
  { name: 'metaTitle', type: 'text', label: 'Meta title', maxLength: 70 },
  { name: 'metaDescription', type: 'textarea', label: 'Meta description', maxLength: 160 },
  { name: 'ogImage', type: 'media', label: 'Social sharing image' },
  { name: 'canonicalUrl', type: 'url', label: 'Canonical URL' },
  { name: 'noIndex', type: 'boolean', label: 'Hide from search engines', defaultValue: false },
];

const BUTTON_STYLES = ['primary', 'secondary', 'link'];

export const coreContentModule: ContentModule = {
  name: 'core',
  register(registry) {
    // --- Components ------------------------------------------------------
    registry
      .registerComponent({
        name: 'seo',
        label: 'SEO',
        icon: 'search',
        category: 'Meta',
        fields: seoFields,
      })
      .registerComponent({
        name: 'button',
        label: 'Button',
        icon: 'mouse-pointer',
        fields: [
          { name: 'label', type: 'text', label: 'Label', required: true, maxLength: 60 },
          { name: 'url', type: 'url', label: 'Link', required: true },
          {
            name: 'style',
            type: 'select',
            label: 'Style',
            options: BUTTON_STYLES,
            defaultValue: 'primary',
          },
          { name: 'openInNewTab', type: 'boolean', label: 'Open in new tab' },
        ],
      })
      .registerComponent({
        name: 'image',
        label: 'Image',
        icon: 'image',
        fields: [
          { name: 'image', type: 'media', label: 'Image', required: true },
          { name: 'caption', type: 'text', label: 'Caption', maxLength: 200 },
        ],
      })
      .registerComponent({
        name: 'social-link',
        label: 'Social link',
        icon: 'share',
        fields: [
          {
            name: 'network',
            type: 'select',
            label: 'Network',
            required: true,
            options: ['instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x', 'other'],
          },
          { name: 'url', type: 'url', label: 'URL', required: true },
        ],
      });

    // --- Generic blocks --------------------------------------------------
    registry
      .registerBlock({
        type: 'hero',
        label: 'Hero',
        description: 'Large heading with optional image and call to action',
        icon: 'layout-template',
        category: 'Layout',
        version: 2,
        fields: [
          { name: 'heading', type: 'text', label: 'Heading', required: true, maxLength: 120 },
          { name: 'subheading', type: 'textarea', label: 'Subheading', maxLength: 300 },
          { name: 'image', type: 'media', label: 'Background image' },
          { name: 'action', type: 'component', component: 'button', label: 'Call to action' },
          {
            name: 'alignment',
            type: 'select',
            label: 'Alignment',
            options: ['left', 'center'],
            defaultValue: 'center',
          },
        ],
        config: { variants: ['default', 'fullscreen'] },
        // Version 1 stored the subheading as "text"; version 2 renamed it.
        migrations: {
          1: (data) => {
            const { text, ...rest } = data;
            return text === undefined ? rest : { ...rest, subheading: text };
          },
        },
      })
      .registerBlock({
        type: 'rich-text',
        label: 'Text',
        description: 'Formatted text section, e.g. an introduction',
        icon: 'text',
        category: 'Text',
        fields: [
          { name: 'heading', type: 'text', label: 'Heading', maxLength: 120 },
          { name: 'body', type: 'richText', label: 'Text', required: true },
        ],
      })
      .registerBlock({
        type: 'image-gallery',
        label: 'Image gallery',
        description: 'Grid or carousel of images',
        icon: 'images',
        category: 'Media',
        fields: [
          { name: 'heading', type: 'text', label: 'Heading', maxLength: 120 },
          {
            name: 'images',
            type: 'media',
            label: 'Images',
            multiple: true,
            maxItems: 48,
            required: true,
          },
          {
            name: 'layout',
            type: 'select',
            label: 'Layout',
            options: ['grid', 'carousel'],
            defaultValue: 'grid',
          },
        ],
      })
      .registerBlock({
        type: 'feature-grid',
        label: 'Feature grid',
        description: 'Cards with icon, title and text',
        icon: 'layout-grid',
        category: 'Layout',
        fields: [
          { name: 'heading', type: 'text', label: 'Heading', maxLength: 120 },
          {
            name: 'items',
            type: 'array',
            label: 'Items',
            minItems: 1,
            maxItems: 12,
            required: true,
            fields: [
              { name: 'icon', type: 'text', label: 'Icon', maxLength: 40 },
              { name: 'title', type: 'text', label: 'Title', required: true, maxLength: 80 },
              { name: 'text', type: 'textarea', label: 'Text', maxLength: 400 },
            ],
          },
        ],
      })
      .registerBlock({
        type: 'testimonials',
        label: 'Testimonials',
        description: 'Guest quotes',
        icon: 'quote',
        category: 'Social proof',
        fields: [
          { name: 'heading', type: 'text', label: 'Heading', maxLength: 120 },
          {
            name: 'items',
            type: 'array',
            label: 'Quotes',
            minItems: 1,
            maxItems: 20,
            required: true,
            fields: [
              { name: 'quote', type: 'textarea', label: 'Quote', required: true, maxLength: 600 },
              { name: 'author', type: 'text', label: 'Author', maxLength: 120 },
              {
                name: 'rating',
                type: 'number',
                label: 'Rating (1–5)',
                integer: true,
                min: 1,
                max: 5,
              },
            ],
          },
        ],
      })
      .registerBlock({
        type: 'call-to-action',
        label: 'Call to action',
        description: 'Short text with one or two buttons',
        icon: 'megaphone',
        category: 'Conversion',
        fields: [
          { name: 'heading', type: 'text', label: 'Heading', required: true, maxLength: 120 },
          { name: 'text', type: 'textarea', label: 'Text', maxLength: 400 },
          {
            name: 'actions',
            type: 'component',
            component: 'button',
            repeatable: true,
            maxItems: 2,
            label: 'Buttons',
          },
        ],
      })
      .registerBlock({
        type: 'contact',
        label: 'Contact',
        description: 'Contact details that are not tied to a location',
        icon: 'mail',
        category: 'Contact',
        fields: [
          { name: 'heading', type: 'text', label: 'Heading', maxLength: 120 },
          { name: 'email', type: 'email', label: 'Email' },
          { name: 'phone', type: 'text', label: 'Phone', maxLength: 40 },
          { name: 'address', type: 'textarea', label: 'Address', maxLength: 400 },
        ],
      });

    // --- Templates ---------------------------------------------------------
    registry
      .registerTemplate({
        name: 'standard',
        label: 'Standard page',
        description: 'Free composition of blocks',
        defaultBlocks: [{ type: 'rich-text', data: {} }],
        maxBlocks: 50,
      })
      .registerTemplate({
        name: 'landing',
        label: 'Landing page',
        description: 'Starts with a hero and ends with a call to action',
        requiredBlocks: ['hero'],
        uniqueBlocks: ['hero'],
        firstBlock: ['hero'],
        defaultBlocks: [
          { type: 'hero', data: {} },
          { type: 'call-to-action', data: {} },
        ],
        maxBlocks: 30,
        layout: { width: 'full' },
      });

    // --- Content types -----------------------------------------------------
    registry
      .registerContentType({
        name: 'page',
        label: 'Page',
        pluralLabel: 'Pages',
        description: 'Pages composed of blocks (page builder)',
        icon: 'file-text',
        fields: [
          { name: 'layout', type: 'dynamicZone', label: 'Content', maxBlocks: 100 },
          { name: 'seo', type: 'component', component: 'seo', label: 'SEO' },
        ],
        templates: ['standard', 'landing'],
      })
      .registerContentType({
        name: 'blogPost',
        label: 'Blog post',
        pluralLabel: 'Blog posts',
        icon: 'newspaper',
        fields: [
          { name: 'excerpt', type: 'textarea', label: 'Excerpt', maxLength: 300 },
          { name: 'coverImage', type: 'media', label: 'Cover image' },
          { name: 'body', type: 'richText', label: 'Text', required: true },
          {
            name: 'related',
            type: 'relationship',
            target: 'entry',
            contentTypes: ['blogPost'],
            multiple: true,
            maxItems: 6,
            label: 'Related posts',
          },
          { name: 'seo', type: 'component', component: 'seo', label: 'SEO' },
        ],
      })
      .registerContentType({
        name: 'event',
        label: 'Event',
        pluralLabel: 'Events',
        icon: 'calendar',
        fields: [
          { name: 'startsAt', type: 'dateTime', label: 'Starts', required: true },
          { name: 'endsAt', type: 'dateTime', label: 'Ends' },
          { name: 'image', type: 'media', label: 'Image' },
          { name: 'description', type: 'richText', label: 'Description' },
          { name: 'ticketUrl', type: 'url', label: 'Tickets / registration' },
          { name: 'seo', type: 'component', component: 'seo', label: 'SEO' },
        ],
      })
      .registerContentType({
        name: 'siteSettings',
        label: 'Site settings',
        kind: 'single',
        icon: 'settings',
        description: 'Global settings per organization, brand or location and locale',
        fields: [
          { name: 'siteName', type: 'text', label: 'Site name', required: true, maxLength: 120 },
          { name: 'logo', type: 'media', label: 'Logo' },
          { name: 'defaultSeo', type: 'component', component: 'seo', label: 'Default SEO' },
          {
            name: 'socialLinks',
            type: 'component',
            component: 'social-link',
            repeatable: true,
            maxItems: 10,
            label: 'Social links',
          },
        ],
      });
  },
};
