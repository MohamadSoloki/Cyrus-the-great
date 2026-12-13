// Find people by phone number, and (in the Android app) by the phone's contact list.
// Numbers are sent to the server, which hashes them for the lookup and does not keep the ones it is asked about.

function countryCode() {
  try { return localStorage.getItem("cyrus.cc") || (/^fa\b/i.test(navigator.language) ? "98" : ""); } catch { return ""; }
}

// "0912 123 4567" -> "+989121234567" using the saved country code; "+" and "00" numbers are taken as international.
function toInternational(raw, cc = countryCode()) {
  let digits = String(raw).replace(/[\s\-().]/g, "");
  if (digits.startsWith("00")) digits = "+" + digits.slice(2);
  if (!digits.startsWith("+")) {
    if (!cc) return null;
    digits = "+" + cc + digits.replace(/^0+/, "");
  }
  return /^\+[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

function contactRow(person, note) {
  const row = node("div", "contact-row");
  const text = node("span", "contact-text");
  text.append(node("strong", "", person.name), node("small", "", `@${person.handle}${note ? " · " + note : ""}`));
  row.append(avatar(person.name, person.id, "mini", person.avatar), text, button("Message", "primary", () => {
    $("dialog").close();
    openDirect(person.handle);
  }));
  return row;
}

async function findByPhone(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const results = form.querySelector(".contact-results");
  const error = form.querySelector(".form-error");
  error.textContent = "";
  const number = toInternational(form.elements.phone.value);
  if (!number) { error.textContent = "Enter a full number: with a country code like +98 912 123 4567, or set your country code under My number."; return; }
  try {
    const found = await api("/contacts/match", "POST", { numbers: [number] });
    results.replaceChildren(...(found.length ? found.map(item => contactRow(item.user)) : [node("p", "dialog-description", "Nobody with that number can be found.")]));
  } catch (failure) { error.textContent = failure.message; }
}

function checkContacts(results, error) {
  error.textContent = "";
  window.onCyrusContacts = async payload => {
    try {
      const data = JSON.parse(payload);
      if (data.error) throw new Error(data.error === "denied" ? "Contacts permission was not given. Allow it in the phone's app settings to use this." : "Could not read the contacts.");
      const names = new Map();
      for (const entry of data) {
        const number = toInternational(entry.number);
        if (number && !names.has(number)) names.set(number, entry.name);
      }
      const found = [];
      const numbers = [...names.keys()];
      for (let start = 0; start < numbers.length; start += 3000) {
        found.push(...await api("/contacts/match", "POST", { numbers: numbers.slice(start, start + 3000) }));
      }
      results.replaceChildren(...(found.length ? found.map(item => contactRow(item.user, names.get(item.phone))) : [node("p", "dialog-description", "None of your contacts are on Cyrus yet.")]));
    } catch (failure) { error.textContent = failure.message; }
  };
  window.CyrusAndroid.request();
}

function showContactFinder() {
  const form = node("form");
  form.append(node("p", "dialog-description", "Find someone by their phone number. They show up only if they added their number and allow it."));
  const label = node("label", "", "Phone number");
  const input = node("input");
  input.name = "phone";
  input.type = "tel";
  input.maxLength = 24;
  input.placeholder = "+98 912 123 4567";
  input.autocomplete = "off";
  label.append(input);
  const error = node("p", "form-error");
  error.setAttribute("role", "alert");
  const results = node("div", "contact-results");
  const search = node("button", "primary", "Search");
  search.type = "submit";
  const actions = node("div", "dialog-buttons");
  if (window.CyrusAndroid) actions.append(button("Check my contacts", "", () => checkContacts(results, error)));
  actions.append(button("My number", "", showMyNumber), search);
  form.append(label, error, actions, results);
  form.addEventListener("submit", findByPhone);
  dialog("Find people by phone", [form]);
  input.focus();
}

async function showMyNumber() {
  let state;
  try { state = await api("/phone"); } catch (failure) { toast(failure.message); return; }
  const remove = button("Remove number", "", async () => {
    try { await api("/phone", "PUT", { phone: null }); $("dialog").close(); toast("Number removed."); }
    catch (failure) { toast(failure.message); }
  });
  formDialog("My number", [
    { label: "Country code (digits only, like 98)", name: "cc", value: countryCode(), max: 4, placeholder: "98", pattern: "[1-9][0-9]{0,3}" },
    { label: "Phone number", name: "phone", type: "tel", max: 24, placeholder: "912 123 4567" },
    { label: "Who can find me", name: "visible", options: [["yes", "Anyone who has my number"], ["no", "Nobody (number stays private)"]] },
  ], "Save", async values => {
    const cc = values.cc.trim();
    const number = toInternational(values.phone, cc);
    if (!number) throw new Error("That number does not look right.");
    await api("/phone", "PUT", { phone: number, discoverable: values.visible === "yes" });
    try { localStorage.setItem("cyrus.cc", cc); } catch { /* the code is only a convenience */ }
    toast("Number saved.");
  }, state.set
    ? `A number is saved${state.discoverable ? " and people can find you with it" : " but hidden"}. Saving again replaces it. Numbers are not verified by SMS yet, so use only your own.`
    : "Numbers are not verified by SMS yet, so use only your own.", state.set ? [remove] : []);
}

$("contact-button").addEventListener("click", showContactFinder);
