// One ingredient of the recipe (spec/SPEC-recipe-editor.md, "Ingredient row").
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  addRow,
  changeRow,
  checkOnLeave,
  chooseInMenu,
  fieldId,
  type Form,
  isFreeLabel,
  problemText,
  removeLabel,
  removeLink,
  removeRow,
  type Row,
  ROW_FIELDS,
  type RowField,
  variantMenu,
} from "../../lib/recipes/editor-form";
import type { SearchItem } from "../../lib/recipes/item-choices";
import type { CatalogProduct } from "../../lib/recipes/types";
import { chevron, cross } from "../../lib/icons";
import { validateName } from "../../lib/normalize";
import Icon from "../Icon";
import { DragRow } from "./DragList";
import ItemField from "./ItemField";
import { type Edit, isComposing } from "./useRecipeEditor";

/** The id of the one <datalist> of all rows. */
export const UNITS_ID = "unit-words";

interface Props {
  row: Row;
  /** From 1. */
  number: number;
  catalog: CatalogProduct[];
  items: SearchItem[];
  edit: Edit;
  onCreateProduct: (key: string) => void;
  /** False if the variant was not created. */
  onCreateVariant: (key: string, name: string) => Promise<boolean>;
}

export default function IngredientRow(props: Props) {
  const { row, number, catalog, items, edit } = props;
  const { key, link, errors, creationError } = row;
  const menu = variantMenu(row, catalog);
  const errorId = (field: RowField) => `${fieldId(key, field)}-error`;

  /** What the fields of the row have in common. */
  const control = (field: RowField, name: string) => ({
    id: fieldId(key, field),
    "aria-label": `${name}, ingrédient ${number}`,
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? errorId(field) : undefined,
    onBlur: () => edit((form) => checkOnLeave(form, key, field)),
  });
  const text = (field: "quantity" | "unit" | "note", name: string) => ({
    ...control(field, name),
    type: "text",
    autoComplete: "off",
    value: row[field],
    onChange: (event: { target: HTMLInputElement }) => {
      const { value } = event.target;
      edit((form) => changeRow(form, key, { [field]: value }));
    },
  });
  /** The button that had the focus goes away with what it removes. */
  const thenItem = (change: (form: Form, key: string) => Form) => () =>
    edit((form) => ({
      ...change(form, key),
      focus: { id: fieldId(key, "item") },
    }));

  return (
    <DragRow
      id={key}
      className="ingredient"
      label={`Déplacer l’ingrédient ${number}`}
    >
      <input {...text("quantity", "Quantité")} />
      <input {...text("unit", "Unité")} list={UNITS_ID} />
      <ItemField
        row={row}
        number={number}
        catalog={catalog}
        items={items}
        edit={edit}
        onCreate={() => props.onCreateProduct(key)}
      />
      {menu && (
        <div className="menu">
          <select
            {...control("variant", "Variante")}
            value={link?.variantId ?? ""}
            onChange={(event) => {
              const { value } = event.target;
              const variant = menu.variants.find(({ id }) => id === value);
              edit((form) => chooseInMenu(form, key, variant ?? null, catalog));
            }}
          >
            <option value="">aucune</option>
            {menu.missing && (
              <option value={menu.missing.id} disabled>
                {menu.missing.name}
              </option>
            )}
            {menu.variants.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <Icon shape={chevron} />
        </div>
      )}
      <input
        {...text("note", "Note")}
        className="note"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || isComposing(event)) return;
          event.preventDefault();
          edit((form) => addRow(form, key));
        }}
      />
      <button
        type="button"
        className="icon-button remove"
        aria-label={`Retirer l’ingrédient ${number}`}
        onClick={() => edit((form) => removeRow(form, key))}
      >
        <Icon shape={cross} />
      </button>
      {/* Always there: if it came when the owner leaves the field, the button
          under it would move away from the click. For the same reason, the CSS
          only makes the two buttons `on-demand` transparent: they show in the
          row that has the focus or the mouse. */}
      <div className="below">
        {isFreeLabel(row) && <span className="no-product">Sans produit</span>}
        {link && row.label !== null && (
          <span className="shown">
            Affiché : {row.label}
            <button
              type="button"
              className="quiet"
              aria-label={`Retirer le texte affiché, ingrédient ${number}`}
              onClick={thenItem(removeLabel)}
            >
              <Icon shape={cross} />
            </button>
          </span>
        )}
        {link && (
          <>
            <NewVariant
              // Another product: what was typed for this one goes away.
              key={link.productId}
              number={number}
              creating={row.creating === "variant"}
              onCreate={(name) => props.onCreateVariant(key, name)}
            />
            <button
              type="button"
              className="quiet on-demand"
              aria-label={`Retirer le lien, ingrédient ${number}`}
              onClick={thenItem(removeLink)}
            >
              Retirer le lien
            </button>
          </>
        )}
      </div>
      {ROW_FIELDS.map(
        (field) =>
          errors[field] && (
            <p className="error" id={errorId(field)} key={field}>
              {errors[field]}
            </p>
          ),
      )}
      {creationError && (
        <p className="error" role="alert">
          {creationError.text}
          {creationError.signIn && (
            <>
              {" "}
              <a href="/connexion?next=/" target="_blank">
                Se connecter
              </a>
            </>
          )}
        </p>
      )}
    </DragRow>
  );
}

/** "Nouvelle variante…". A name that is not created yet is not in the recipe. */
function NewVariant(props: {
  number: number;
  creating: boolean;
  onCreate: (name: string) => Promise<boolean>;
}) {
  const { number, creating } = props;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const returnFocus = useRef(false);
  const errorId = `new-variant-${number}-error`;

  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  useLayoutEffect(() => {
    if (open || !returnFocus.current) return;
    returnFocus.current = false;
    opener.current?.focus();
  }, [open]);

  function close() {
    // Not if the owner went on to another field during the creation.
    returnFocus.current =
      box.current?.contains(document.activeElement) ?? false;
    setOpen(false);
    setName("");
    setError(null);
  }

  async function create() {
    if (creating) return;
    if (validateName(name) === "too-long") {
      setError(problemText({ field: "item", index: 0, reason: "too-long" }));
      return;
    }
    if (await props.onCreate(name)) close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (isComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void create();
    } else if (event.key === "Escape" && !creating) {
      event.preventDefault();
      close();
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        ref={opener}
        className="quiet on-demand"
        aria-label={`Nouvelle variante…, ingrédient ${number}`}
        onClick={() => setOpen(true)}
      >
        Nouvelle variante…
      </button>
    );
  }
  return (
    <span className="new-variant" ref={box}>
      <input
        ref={field}
        type="text"
        autoComplete="off"
        aria-label={`Nouvelle variante, ingrédient ${number}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        readOnly={creating}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
        onKeyDown={onKeyDown}
      />
      <button type="button" onClick={() => void create()}>
        Créer
      </button>
      <button type="button" onClick={() => !creating && close()}>
        Annuler
      </button>
      {error && (
        <span className="error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
