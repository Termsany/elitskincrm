import { describe, expect, it } from "vitest";
import { clinicKey, clinicPairs, doctorPairs, withoutDismissed, type MClinic, type MDoctor } from "@/lib/merge-match";

const c = (id: string, name: string, city: string, clients: number[] = []): MClinic => ({ id, name, city, clients, doctors: 1, visits: 0 });
const d = (id: string, name: string, clinic_id: string | null, phone = ""): MDoctor => ({ id, name, clinic_id, clinic_name: "", phone, visits: 0 });

describe("clinic duplicates", () => {
  it("drops punctuation, generic words and the clinic's own city", () => {
    expect(clinicKey("HOSN - Dammam", "Dammam")).toBe(clinicKey("HOSN Dammam", "Dammam"));
    expect(clinicKey("Sola Clinic", "Al Khobar")).toBe(clinicKey("Sola", "Al Khobar"));
    expect(clinicKey("cham khobar", "Al Khobar")).toBe(clinicKey("Cham Clinic", "Al Khobar"));
  });
  it("finds the real duplicates, including a typo", () => {
    const p = clinicPairs([c("1", "HOSN - Dammam", "Dammam"), c("2", "HOSN Dammam", "Dammam"), c("3", "Alhokial hair transplant", "Al Khobar"), c("4", "Al hokail hair transplant", "Al Khobar"), c("5", "Sola", "Al Khobar"), c("6", "Sola Clinic", "Al Khobar")]);
    expect(p.map(x => x.a + x.b).sort()).toEqual(["12", "34", "56"]);
    expect(p.find(x => x.a === "3")?.strength).toBe("possible");
  });
  it("never pairs different branches or different cities", () => {
    expect(clinicPairs([c("1", "HOSN Dammam", "Dammam"), c("2", "HOSN Dahran", "Al Khobar"), c("3", "HOSN yarmouk", "Al Khobar")])).toEqual([]);
    expect(clinicPairs([c("1", "Bright", "Dammam"), c("2", "Bright", "Riyadh")])).toEqual([]);
  });
  it("never pairs clinics linked to different Daftra customers", () => {
    expect(clinicPairs([c("1", "Sola", "Al Khobar", [10]), c("2", "Sola Clinic", "Al Khobar", [11])])).toEqual([]);
    expect(clinicPairs([c("1", "Sola", "Al Khobar", [10]), c("2", "Sola Clinic", "Al Khobar", [10])])).toHaveLength(1);
  });
});

describe("doctor duplicates", () => {
  it("same name in the same clinic or with the same phone is strong; two clinics is only possible", () => {
    const p = doctorPairs([d("1", "Dr. Hala Sampleson", "c1"), d("2", "hala sampleson", "c1"), d("3", "Testaa Mohamed", "c2", "0551234567"), d("4", "testaa  mohamed", "c3", "+966551234567"), d("5", "Rana Ali", "c1"), d("6", "Rana Ali", "c9")]);
    const by = Object.fromEntries(p.map(x => [x.a + x.b, x.strength]));
    expect(by).toEqual({ "12": "strong", "34": "strong", "56": "possible" });
  });
  it("finds one doctor typed with ك or ق (هالة كرماني / هالة قرماني), in Arabic or Latin letters", () => {
    expect(doctorPairs([d("1", "د. هالة كرماني", "c1"), d("2", "هالة قرماني", "c1")]).map(x => x.a + x.b)).toEqual(["12"]);
    expect(doctorPairs([d("1", "Hala Karamany", "c1"), d("2", "Hala Qaramani", "c1")]).map(x => x.a + x.b)).toEqual(["12"]);
  });
  it("finds one doctor written in Latin letters two ways, and keeps two different names apart", () => {
    const same = [["Shireen Tabboula", "Shirine Taboula"], ["Lina Al Badarane", "Lina Albaddani"], ["Mohamed Bassem", "Mohamed Basem"], ["Mawada Sakhlouf", "Mawada Saklouf"],
      ["Rola Setwali", "Rola setwally"], ["Shermin Abo Zaid", "shermeen abuzaid"], ["Ebtesar Farouk", "ibtesar farouq"]];
    for (const [a, b] of same) expect(doctorPairs([d("1", a, "c1"), d("2", b, "c1")]), `${a} / ${b}`).toHaveLength(1);
    const apart = [["Mohamed Atef", "Mahmoud Atef"], ["Ahmed Hassan", "Ahmed Hossam"], ["Mohamed Fathy", "Mohamed Fawzy"], ["Noura Alharbi", "Noura Alhazmi"], ["Reem Almutairi", "Reem Alotaibi"]];
    for (const [a, b] of apart) expect(doctorPairs([d("1", a, "c1"), d("2", b, "c1")]), `${a} / ${b}`).toHaveLength(0);
    // without the same clinic or phone, a spelling match alone is not enough
    expect(doctorPairs([d("1", "Shireen Tabboula", "c1"), d("2", "Shirine Taboula", "c2")])).toHaveLength(0);
  });
  it("ignores different people", () => {
    expect(doctorPairs([d("1", "Ahmed Ali", "c1"), d("2", "Ahmed Adel", "c1")])).toEqual([]);
  });
});

describe("doctor duplicates: confidence and near-misses", () => {
  const dc = (id: string, name: string, o: Partial<MDoctor> = {}): MDoctor => ({ id, name, clinic_id: null, clinic_name: "", city: "", phone: "", visits: 0, ...o });
  it("ranks by what backs the name up: phone and clinic first, a name alone last", () => {
    const p = doctorPairs([
      dc("1", "Huda Saleh", { clinic_id: "c1", phone: "0551112222", city: "Riyadh" }), dc("2", "د. هدى", { clinic_id: "c1" }), dc("3", "Dr. Huda Saleh", { clinic_id: "c1", phone: "+966 55 111 2222", city: "Riyadh" }),
      dc("4", "Mona Fathy", { clinic_id: "c2", city: "Jeddah" }), dc("5", "mona fathy", { clinic_id: "c3", city: "Jeddah" }),
    ]);
    expect(p.map(x => [x.a + x.b, x.score, x.strength])).toEqual([["13", 100, "strong"], ["45", 50, "possible"]]);
    expect(p[0].why).toBe("نفس الاسم · نفس رقم الهاتف · نفس العيادة");
  });
  it("the same clinic spelled two ways, or the same Daftra customer, backs the name up", () => {
    const p = doctorPairs([
      dc("1", "Noha Adel", { clinic_id: "c1", clinic_name: "Sola Clinic", city: "Al Khobar" }), dc("2", "نهى عادل", { clinic_id: "c2", clinic_name: "Sola", city: "Al Khobar" }),
      dc("3", "Noha Adel", { clinic_id: "c3", clinic_name: "Sola", city: "Al Khobar" }),
      dc("4", "Reem Saad", { clinic_id: "c4", clinic_name: "Bright", city: "Dammam", clients: [7] }), dc("5", "Reem Saad", { clinic_id: "c5", clinic_name: "Bright Derma", city: "Dammam", clients: [7] }),
    ]);
    const by = Object.fromEntries(p.map(x => [x.a + x.b, [x.score, x.why]]));
    expect(by["13"]).toEqual([80, "نفس الاسم · نفس العيادة بكتابة مختلفة"]);
    expect(by["45"]).toEqual([75, "نفس الاسم · نفس عميل دفترة"]);
    expect(by["12"]).toBeUndefined(); // an Arabic and a Latin spelling are two names to the matcher
  });
  it("never pairs near-misses", () => {
    expect(doctorPairs([dc("1", "Sara Ahmed", { city: "Riyadh" }), dc("2", "Sara Ahmed", { city: "Jeddah" })])).toEqual([]); // two cities
    expect(doctorPairs([dc("1", "Sara Ahmed", { city: "Riyadh", clients: [1] }), dc("2", "Sara Ahmed", { city: "Riyadh", clients: [2] })])).toEqual([]); // two Daftra customers
    expect(doctorPairs([dc("1", "Abdullah Saleh", { clinic_id: "c1" }), dc("2", "Abdullah Salem", { clinic_id: "c2" })])).toEqual([]); // one letter, nothing else
    expect(doctorPairs([dc("1", "Ali", { clinic_id: "c1" }), dc("2", "Ali", { clinic_id: "c1" })])).toEqual([]); // too short to tell
  });
  it("the same phone wins over two cities", () => {
    const p = doctorPairs([dc("1", "Sara Ahmed", { city: "Riyadh", phone: "0501234567" }), dc("2", "Sara Ahmed", { city: "Jeddah", phone: "966501234567" })]);
    expect(p.map(x => [x.score, x.strength])).toEqual([[80, "strong"]]);
  });
  it("a one-letter typo in the same clinic is still found", () => {
    expect(doctorPairs([dc("1", "Abdullah Saleh", { clinic_id: "c1" }), dc("2", "Abdullah Salem", { clinic_id: "c1" })]).map(x => x.score)).toEqual([70]);
  });
});

describe("«ليسا مكررين» is remembered", () => {
  const pairs = doctorPairs([d("a", "Rana Ali", "c1"), d("b", "rana ali", "c1"), d("c", "Huda Omar", "c2"), d("e", "huda omar", "c2")]);
  it("drops a dismissed pair in either order, for its own kind only", () => {
    expect(pairs).toHaveLength(2);
    expect(withoutDismissed(pairs, "doctor", [{ kind: "doctor", a: "b", b: "a" }]).map(p => p.a + p.b)).toEqual(["ce"]);
    expect(withoutDismissed(pairs, "doctor", [{ kind: "clinic", a: "a", b: "b" }])).toHaveLength(2);
  });
  it("clinic pairs are scored and sorted too", () => {
    const p = clinicPairs([c("1", "Alhokial hair transplant", "Al Khobar"), c("2", "Al hokail hair transplant", "Al Khobar"), c("3", "Sola", "Al Khobar", [5]), c("4", "Sola Clinic", "Al Khobar", [5])]);
    expect(p.map(x => [x.a + x.b, x.score])).toEqual([["34", 100], ["12", 55]]);
  });
});

describe("one doctor typed by hand in two ways", () => {
  // invented names and numbers
  const at = (id: string, name: string, clinic_name: string, city: string, phone = ""): MDoctor => ({ id, name, clinic_id: id, clinic_name, city, phone, visits: 0 });
  const found = (x: MDoctor, y: MDoctor) => doctorPairs([x, y])[0]?.strength ?? null;
  it("is likely the same when the phone agrees, even with a digit added or another family name", () => {
    expect(found(at("1", "Karim Alzayadi", "Testara", "Riyadh", "0500000123"), at("2", "Karim Zayadi", "Testaara North", "Riyadh", "500000123"))).toBe("strong");
    expect(found(at("1", "Emad Sample", "Testara", "Jeddah", "500000456"), at("2", "Imad Example", "Testara", "Jeddah", "0500000456"))).toBe("strong");
    expect(found(at("1", "Tarek Sample", "Testara", "Riyadh", "5500000789"), at("2", "Tarek Example", "Testara", "Riyadh", "0 50 000 0789"))).toBe("strong");
  });
  it("is only possible when nothing but the clinic's name or the city agrees", () => {
    expect(found(at("1", "Kamal El Zardy", "AL Testea Hospital - Jeddah", "Jeddah"), at("2", "Kaml Zardi", "Altesta", "Jeddah"))).toBe("possible");
    expect(found(at("1", "Basser Abdelkafi", "Testara", "Riyadh"), at("2", "Baser Abd Al Kafi", "TESTARA - North", "Riyadh"))).toBe("possible");
    expect(found(at("1", "Nesreen", "Testara", "Riyadh"), at("2", "Nesrin Example", "Testara", "Riyadh"))).toBe("possible");
  });
  it("leaves two doctors apart: another first name on a shared phone, or another family name without one", () => {
    expect(found(at("1", "Karim Zayadi", "Testara", "Riyadh", "0500000123"), at("2", "Laila Sample", "Examplia", "Riyadh", "0500000123"))).toBeNull();
    expect(found(at("1", "Karim Zayadi", "Testara", "Riyadh"), at("2", "Karim Hosny", "Testara", "Riyadh"))).toBeNull();
    expect(found(at("1", "Mohamed Atef", "Testara", "Riyadh"), at("2", "Mahmoud Atef", "Testara", "Riyadh"))).toBeNull();
  });
});
