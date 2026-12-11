import { WEEKDAYS, type OpeningPeriod, type Weekday } from '@orven/sdk';
import { Button, FieldGroup } from './ui';

const DAY_LABEL: Record<Weekday, string> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

/**
 * Regular weekly opening periods in the location's time zone. A period that
 * closes before it opens ends after midnight (e.g. 18:00–02:00). The server
 * validates every period.
 */
export function OpeningHoursEditor(props: {
  value: OpeningPeriod[];
  onChange: (value: OpeningPeriod[]) => void;
  disabled?: boolean;
}) {
  const update = (index: number, patch: Partial<OpeningPeriod>) => {
    props.onChange(
      props.value.map((period, position) =>
        position === index ? { ...period, ...patch } : period,
      ),
    );
  };
  const remove = (index: number) => {
    props.onChange(props.value.filter((_, position) => position !== index));
  };
  const add = () => {
    const last = props.value.at(-1);
    const nextDay = last ? WEEKDAYS[(WEEKDAYS.indexOf(last.day) + 1) % WEEKDAYS.length] : 'monday';
    props.onChange([
      ...props.value,
      { day: nextDay ?? 'monday', opens: last?.opens ?? '11:00', closes: last?.closes ?? '22:00' },
    ]);
  };

  return (
    <FieldGroup
      label="Opening hours"
      hint="Local time of the location. A period that closes before it opens ends after midnight."
    >
      {props.value.length === 0 && <p className="muted">No opening hours yet.</p>}
      <ul className="opening-hours">
        {props.value.map((period, index) => {
          const position = `period ${String(index + 1)}`;
          return (
            <li key={index} className="form__row">
              <select
                className="select"
                aria-label={`Day of ${position}`}
                value={period.day}
                disabled={props.disabled}
                onChange={(event) => update(index, { day: event.target.value as Weekday })}
              >
                {WEEKDAYS.map((day) => (
                  <option key={day} value={day}>
                    {DAY_LABEL[day]}
                  </option>
                ))}
              </select>
              <input
                className="input"
                type="time"
                aria-label={`Opens, ${position}`}
                value={period.opens}
                disabled={props.disabled}
                onChange={(event) => update(index, { opens: event.target.value })}
              />
              <input
                className="input"
                type="time"
                aria-label={`Closes, ${position}`}
                value={period.closes}
                disabled={props.disabled}
                onChange={(event) => update(index, { closes: event.target.value })}
              />
              <Button
                variant="ghost"
                size="small"
                aria-label={`Remove ${position}`}
                disabled={props.disabled}
                onClick={() => remove(index)}
              >
                Remove
              </Button>
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" size="small" disabled={props.disabled} onClick={add}>
        Add period
      </Button>
    </FieldGroup>
  );
}
