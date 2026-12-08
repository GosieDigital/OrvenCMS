import { describe, expect, it } from 'vitest';
import { generateOpenApiDocument } from '@orven/api';
import { renderApiReference } from './render.js';

describe('renderApiReference', () => {
  it('lists every operation of the generated OpenAPI document', () => {
    const document = generateOpenApiDocument();
    const html = renderApiReference(document);
    expect(html).toContain('/v1/organizations/{organizationId}/dishes/{dishId}');
    expect(html).toContain('<code class="m delete">DELETE</code>');
    expect(html).toContain('<code>Dish</code>');
  });
});
