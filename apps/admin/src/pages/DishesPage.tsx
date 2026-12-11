import {
  ALLERGENS,
  DIETARY_TAGS,
  type Allergen,
  type BrandDto,
  type DietaryTag,
  type DishDto,
  type OrganizationDto,
} from '@orven/sdk';
import { useCallback, useState, type SubmitEvent } from 'react';
import { RequireOrganization } from '../components/Guards';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FieldGroup,
  PageHeader,
} from '../components/ui';
import { describeError, useApi } from '../lib/api';
import { formatMoney, humanize, parseAmountToMinor } from '../lib/format';
import { dishActions, dishCreateTargets } from '../lib/hospitality-permissions';
import { useOrganizations } from '../lib/organization';
import { useAsync } from '../lib/use-async';

function toggle<T>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
}

function ChipGroup<T extends string>(props: {
  options: readonly T[];
  value: T[];
  onChange: (value: T[]) => void;
}) {
  return (
    <div className="checkbox-group">
      {props.options.map((option) => (
        <label key={option} className="chip-toggle">
          <input
            type="checkbox"
            checked={props.value.includes(option)}
            onChange={() => props.onChange(toggle(props.value, option))}
          />
          {humanize(option)}
        </label>
      ))}
    </div>
  );
}

function CreateDishForm(props: {
  organization: OrganizationDto;
  /** Whether an organization-wide dish may be created (`dish:create` at the organization). */
  organizationWide: boolean;
  /** Brands with `dish:create`. */
  brands: BrandDto[];
  onCreated: () => void;
}) {
  const api = useApi();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [chosenBrandId, setBrandId] = useState<string | null>(null);
  // Default to the first target the caller may create in.
  const brandId = chosenBrandId ?? (props.organizationWide ? '' : (props.brands[0]?.id ?? ''));
  const [price, setPrice] = useState('');
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [dietaryTags, setDietaryTags] = useState<DietaryTag[]>([]);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setError(null);
    const amountMinor = price.trim() === '' ? null : parseAmountToMinor(price);
    if (amountMinor === null && price.trim() !== '') {
      setError('Enter the price as a number, e.g. 12.50');
      return;
    }
    try {
      await api.dishes.create(props.organization.id, {
        name,
        description: description.trim() === '' ? null : description,
        brandId: brandId === '' ? null : brandId,
        allergens,
        dietaryTags,
        basePrice:
          amountMinor === null
            ? null
            : { amountMinor, currency: props.organization.defaultCurrency },
      });
      setName('');
      setDescription('');
      setPrice('');
      setAllergens([]);
      setDietaryTags([]);
      props.onCreated();
    } catch (caught) {
      setError(describeError(caught));
    }
  };

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {error && <Alert tone="error">{error}</Alert>}
      <Field label="Name">
        <input
          className="input"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field label="Description">
        <textarea
          className="textarea"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <div className="form__row">
        <Field label="Brand">
          <select
            className="select"
            value={brandId}
            onChange={(event) => setBrandId(event.target.value)}
          >
            {props.organizationWide && <option value="">All brands (organization-wide)</option>}
            {props.brands.map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Base price (${props.organization.defaultCurrency})`}>
          <input
            className="input"
            inputMode="decimal"
            placeholder="12.50"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </Field>
      </div>
      <FieldGroup label="Allergens" hint="EU Regulation 1169/2011, Annex II">
        <ChipGroup options={ALLERGENS} value={allergens} onChange={setAllergens} />
      </FieldGroup>
      <FieldGroup label="Dietary tags">
        <ChipGroup options={DIETARY_TAGS} value={dietaryTags} onChange={setDietaryTags} />
      </FieldGroup>
      <Button type="submit" disabled={name.trim() === ''}>
        Create dish
      </Button>
    </form>
  );
}

const STATUS_TONE = { draft: 'warning', published: 'success', unpublished: 'neutral' } as const;

function DishRow(props: {
  dish: DishDto;
  organization: OrganizationDto;
  brandName: string;
  onChanged: () => void;
  onError: (error: unknown) => void;
}) {
  const api = useApi();
  const { canAt } = useOrganizations();
  const { dish } = props;
  const allowed = dishActions(canAt, dish);
  const run = (action: () => Promise<unknown>) => {
    action().then(props.onChanged, props.onError);
  };
  return (
    <tr>
      <td>
        <strong>{dish.name}</strong>
        {dish.description && <div className="muted">{dish.description}</div>}
      </td>
      <td>{props.brandName}</td>
      <td>
        {dish.allergens.length === 0 ? (
          <span className="muted">None declared</span>
        ) : (
          dish.allergens.map((allergen) => <Badge key={allergen}>{humanize(allergen)}</Badge>)
        )}
        {dish.dietaryTags.map((tag) => (
          <Badge key={tag} tone="accent">
            {humanize(tag)}
          </Badge>
        ))}
      </td>
      <td>{formatMoney(dish.basePrice, props.organization.defaultLocale)}</td>
      <td>
        <Badge tone={STATUS_TONE[dish.status]}>{humanize(dish.status)}</Badge>
        {dish.hasUnpublishedChanges && (
          <div className="muted">Unpublished changes: guests still see the published version.</div>
        )}
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {allowed.unpublish && (
          <Button
            variant="secondary"
            onClick={() =>
              run(() =>
                api.dishes.unpublish(props.organization.id, dish.id, { revision: dish.revision }),
              )
            }
          >
            Unpublish
          </Button>
        )}{' '}
        {allowed.publish && (
          <Button
            variant="secondary"
            onClick={() =>
              run(() =>
                api.dishes.publish(props.organization.id, dish.id, { revision: dish.revision }),
              )
            }
          >
            {dish.status === 'published' ? 'Publish changes' : 'Publish'}
          </Button>
        )}{' '}
        {allowed.delete && (
          <Button
            variant="secondary"
            aria-label={`Delete ${dish.name}`}
            onClick={() => {
              if (globalThis.confirm(`Delete "${dish.name}"?`))
                run(() =>
                  api.dishes.delete(props.organization.id, dish.id, { revision: dish.revision }),
                );
            }}
          >
            Delete
          </Button>
        )}
      </td>
    </tr>
  );
}

function DishesView(props: { organization: OrganizationDto }) {
  const api = useApi();
  const { canAt } = useOrganizations();
  const id = props.organization.id;
  const load = useCallback(async () => {
    const [brands, dishes] = await Promise.all([
      api.brands.list(id, { limit: 200 }),
      api.dishes.list(id, { limit: 200 }),
    ]);
    return { brands: brands.data, dishes: dishes.data };
  }, [api, id]);
  const { data, error, reload } = useAsync(load);
  const [actionError, setActionError] = useState<unknown>(null);
  const brands = data?.brands ?? [];
  const targets = dishCreateTargets(canAt, brands);
  const canCreate = targets.organization || targets.brands.length > 0;
  const brandName = (brandId: string | null) =>
    brandId === null ? 'All brands' : (brands.find((brand) => brand.id === brandId)?.name ?? '—');

  return (
    <div className="grid grid--two">
      <div className="grid">
        {error !== undefined && <Alert tone="error">{describeError(error)}</Alert>}
        {actionError !== null && <Alert tone="error">{describeError(actionError)}</Alert>}
        <Card title="Dish catalog" flush>
          {data?.dishes.length === 0 ? (
            <EmptyState title="No dishes yet">
              {canCreate ? 'Create your first dish with the form.' : 'No dishes have been added.'}
            </EmptyState>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Dish</th>
                  <th>Brand</th>
                  <th>Allergens &amp; tags</th>
                  <th>Price</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(data?.dishes ?? []).map((dish) => (
                  <DishRow
                    key={dish.id}
                    dish={dish}
                    organization={props.organization}
                    brandName={brandName(dish.brandId)}
                    onChanged={() => {
                      setActionError(null);
                      reload();
                    }}
                    onError={setActionError}
                  />
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      {canCreate && (
        <Card title="New dish">
          <CreateDishForm
            organization={props.organization}
            organizationWide={targets.organization}
            brands={targets.brands}
            onCreated={reload}
          />
        </Card>
      )}
    </div>
  );
}

export function DishesPage() {
  return (
    <>
      <PageHeader
        title="Dishes"
        description="Your dish catalog with allergens, dietary information and base prices. Changes reach guests only when a dish is published (managers and administrators)."
      />
      <RequireOrganization>
        {(organization) => <DishesView organization={organization} />}
      </RequireOrganization>
    </>
  );
}
