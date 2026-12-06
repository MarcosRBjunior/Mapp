import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { Input } from '@/components/ui/input';
import { filterCountries } from './normalize';

interface SearchOption {
  code: string;
  name: string;
}

interface CountrySearchProps {
  countries: readonly SearchOption[] | undefined;
  isError: boolean;
  onSelect: (code: string) => void;
}

export function CountrySearch({ countries, isError, onSelect }: CountrySearchProps) {
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = useMemo(
    () => (countries ? filterCountries(countries, text) : []),
    [countries, text],
  );

  const inputId = `${id}-input`;
  const listId = `${id}-list`;
  const expanded = open && text.trim() !== '';
  // The list can shrink under a highlighted option (the countries change with the metric).
  const current = active < options.length ? active : -1;
  const placeholder = isError
    ? 'Busca indisponível'
    : countries
      ? 'Digite o nome do país'
      : 'Carregando países…';

  function select(option: SearchOption) {
    onSelect(option.code);
    setText('');
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((index) =>
        options.length === 0 ? -1 : index >= options.length ? 0 : (index + 1) % options.length,
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActive((index) =>
        options.length === 0 ? -1 : index <= 0 ? options.length - 1 : index - 1,
      );
    } else if (event.key === 'Enter') {
      if (!expanded) return;
      const option = options[current] ?? options[0];
      if (option) {
        event.preventDefault();
        select(option);
      }
    } else if (event.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div className="relative flex min-w-[min(100%,280px)] flex-col">
      <label htmlFor={inputId} className="sr-only">
        Buscar país
      </label>
      <Input
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && current >= 0 ? `${id}-option-${current}` : undefined}
        autoComplete="off"
        value={text}
        disabled={!countries}
        placeholder={placeholder}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Países encontrados"
        className="absolute top-full right-0 left-0 z-50 mt-1 rounded-md border bg-popover py-1 text-popover-foreground shadow-md"
        hidden={!expanded || options.length === 0}
      >
        {options.map((option, index) => (
          <li
            key={option.code}
            id={`${id}-option-${index}`}
            role="option"
            aria-selected={index === current}
            className="cursor-pointer px-3 py-1.5 text-sm hover:bg-accent aria-selected:bg-accent"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => select(option)}
          >
            {option.name}
          </li>
        ))}
      </ul>
      {expanded && options.length === 0 && (
        <p
          className="absolute top-full right-0 left-0 z-50 mt-1 rounded-md border bg-popover px-3 py-2 text-sm shadow-md"
          role="status"
        >
          Nenhum país encontrado
        </p>
      )}
    </div>
  );
}
