/-!
# Schedule world: the algebra and logic behind the rule contract

Core Lean 4 only (no Mathlib). The log identities are stated for exact integer
log levels. The dollar-gap identities and tolerance counterexample use integer
amounts directly. The reference checks handle the measured values and thresholds.
-/

namespace ScheduleWorld

/-! ## 1. Telescoping: relations measured as level differences compose along walks -/

/-- Sum of level differences along a walk that starts at `a` and visits `l` in order. -/
def walk {α : Type} (lvl : α → Int) : α → List α → Int
  | _, [] => 0
  | a, b :: rest => (lvl b - lvl a) + walk lvl b rest

/-- Last node of the walk. -/
def endpoint {α : Type} : α → List α → α
  | a, [] => a
  | _, b :: rest => endpoint b rest

theorem walk_telescopes {α : Type} (lvl : α → Int) (a : α) (l : List α) :
    walk lvl a l = lvl (endpoint a l) - lvl a := by
  induction l generalizing a with
  | nil => simp [walk, endpoint]
  | cons b rest ih => simp [walk, endpoint, ih]; omega

/-- Any closed walk of exact relations multiplies to 1 (sums to 0 in log space). -/
theorem closed_walk_is_zero {α : Type} (lvl : α → Int) (a : α) (l : List α)
    (closed : endpoint a l = a) : walk lvl a l = 0 := by
  rw [walk_telescopes, closed]; omega

/-- Weight-version changes telescope: going v0 → v1 → v2 equals v0 → v2, code by code. -/
theorem version_maps_compose (w0 w1 w2 : Int) : (w2 - w1) + (w1 - w0) = w2 - w0 := by omega

/-! ## 2. Measured cycles: the consistency check never fires on valid error bounds -/

/-- Each edge: (estimate, true value, error bound). -/
def sEst : List (Int × Int × Int) → Int
  | [] => 0
  | (e, _, _) :: xs => e + sEst xs
def sTru : List (Int × Int × Int) → Int
  | [] => 0
  | (_, t, _) :: xs => t + sTru xs
def sErr : List (Int × Int × Int) → Int
  | [] => 0
  | (_, _, r) :: xs => r + sErr xs

/-- Every estimate lies within its stated bound of the true value. -/
def WellBounded : List (Int × Int × Int) → Prop
  | [] => True
  | (e, t, r) :: xs => (-r ≤ e - t ∧ e - t ≤ r) ∧ WellBounded xs

theorem error_bounds_add (l : List (Int × Int × Int)) (h : WellBounded l) :
    -(sErr l) ≤ sEst l - sTru l ∧ sEst l - sTru l ≤ sErr l := by
  induction l with
  | nil => simp [sEst, sTru, sErr]
  | cons x xs ih =>
    obtain ⟨e, t, r⟩ := x
    simp [WellBounded] at h
    have := ih h.2
    simp [sEst, sTru, sErr]
    omega

/-- Conditional bound: if the true edge values sum to zero and every estimate is within
its bound, the estimated sum is within the summed bounds. This does not by itself justify
an alarm on measured medians: medians of different code sets need not add, and 95%
intervals are not certain bounds. The spec therefore does not use it as a stop rule. -/
theorem cycle_alarm_sound (l : List (Int × Int × Int)) (h : WellBounded l)
    (closed : sTru l = 0) : -(sErr l) ≤ sEst l ∧ sEst l ≤ sErr l := by
  have := error_bounds_add l h
  omega

/-! ## 3. The label square: collapse is a difference in hospital-to-payer factors -/

/-- For one comparable code, these are the hospital and payer log amounts for
labels a and b. The difference of the pair's log ratios equals the difference
of the two log payer-over-hospital factors. -/
theorem square_identity (Ha Hb Pa Pb : Int) :
    (Pb - Pa) - (Hb - Ha) = (Pb - Hb) - (Pa - Ha) := by omega

/-- For one code, the pair's log ratios agree iff the two log factors agree. -/
theorem square_commutes_iff (Ha Hb Pa Pb : Int) :
    (Pb - Pa = Hb - Ha) ↔ (Pb - Hb = Pa - Ha) := by omega

/-- Exact equality on the hospital side of one code reduces a payer-side
discrepancy for that code to a difference in the log factors. -/
theorem collapse_iff (Ha Hb Pa Pb : Int) (hosp_equal : Hb - Ha = 0) :
    (Pb - Pa ≠ 0) ↔ (Pb - Hb ≠ Pa - Ha) := by omega

/-- The corresponding exact, per-code result for a reverse discrepancy. -/
theorem reverse_iff (Ha Hb Pa Pb : Int) (payer_equal : Pb - Pa = 0) :
    (Hb - Ha ≠ 0) ↔ (Pb - Hb ≠ Pa - Ha) := by omega

def WithinDollar (a b : Int) : Prop := -1 ≤ b - a ∧ b - a ≤ 1

/-- The boundary example uses whole-dollar amounts. -/
theorem within_dollar_not_transitive :
    WithinDollar 1000 1001 ∧ WithinDollar 1001 1002 ∧ ¬ WithinDollar 1000 1002 := by
  unfold WithinDollar
  decide

/-- Two valid partitions induce the same grouping whenever each realizes all
pair verdicts. The particular names attached to the groups may differ. -/
theorem partition_grouping_unique {L X Y : Type} (verdict : L → L → Prop)
    (left : L → X) (right : L → Y)
    (hl : ∀ a b, left a = left b ↔ verdict a b)
    (hr : ∀ a b, right a = right b ↔ verdict a b) :
    ∀ a b, left a = left b ↔ right a = right b := by
  intro a b
  exact (hl a b).trans (hr a b).symm

/-! ## 4. Closed and non-closed families -/

/-- Identity: scaling both schedules by one common factor d turns a gap b into the gap d·b,
which is still the same for every code. (A one-line identity, recorded for reference.) -/
theorem gap_survives_same_factor (d t b : Int) : d * (t + b) - d * t = d * b := by
  rw [Int.mul_add]; omega

/-- Counterexample: with different factors per code (a weight-version change) a constant
gap does not stay constant; factors 2 and 3 turn a gap of 1 into 2 and 3. The composed
map is still affine per code with known coefficients, so it can be checked, but it no
longer reduces to one constant. -/
theorem gap_breaks_across_versions :
    ¬ ∀ (d0 d1 t0 t1 b : Int), d0 * (t0 + b) - d0 * t0 = d1 * (t1 + b) - d1 * t1 := by
  intro h
  have := h 2 3 0 0 1
  omega

/-! ## 5. Network assignment: what confirmation entails under A1

These theorems model candidates and memberships, not how candidates are enumerated.
A1 assumes the actual file is a candidate; candidate completeness (A1c) is checked by
E4 in the Python stage, not derived here. Under A1 and consistent evidence, any sole
surviving candidate is entailed, witnessed or not (`sole_survivor_entailed`). The
positive witness is what discharges A1's membership claim for the confirmed file
(`confirmed_has_member_witness`); it does not check A1a–A1c. -/

/-- The exact plan scope, when documented, filters occurrences within a family
before projection to files. The proof layer assumes the supplied documents. -/
def ScopedCandidates {P F : Type} (inFamily : P → Prop) (inExactScope : P → Prop)
    (links : P → F → Prop) (f : F) : Prop :=
  ∃ p, inFamily p ∧ inExactScope p ∧ links p f

theorem exact_scope_excludes_outside_files {P F : Type} (inFamily inExactScope : P → Prop)
    (links : P → F → Prop) (f : F) (outside : ∀ p, links p f → ¬ inExactScope p) :
    ¬ ScopedCandidates inFamily inExactScope links f := by
  rintro ⟨p, _, scope, link⟩
  exact outside p link scope

/-- Evidence for one hospital label in one index snapshot. `cands` must be every file
linked from the documented scope. `mem f` is `some true` for a
positive provider-group witness, `some false` for absence verified on a complete
provider section, and `none` when unknown. -/
structure Evidence (F : Type) where
  cands : List F
  mem : F → Option Bool
  /-- File sets listed by the scoped plan occurrences. -/
  occs : List (List F) := []

/-- A possible state of the world: which files truly include the hospital, and which
file the hospital's label truly refers to. -/
structure World (F : Type) where
  member : F → Bool
  actual : F

/-- The world agrees with every known membership. -/
def Consistent {F : Type} (ev : Evidence F) (w : World F) : Prop :=
  ∀ f b, ev.mem f = some b → w.member f = b

/-- Assumption A1: the label refers to a candidate file whose network includes the hospital. -/
def A1 {F : Type} (ev : Evidence F) (w : World F) : Prop :=
  w.actual ∈ ev.cands ∧ w.member w.actual = true

/-- The confirmation rule: a positive witness for `f` and verified absence for every
other candidate. -/
def Confirms {F : Type} (ev : Evidence F) (f : F) : Prop :=
  f ∈ ev.cands ∧ ev.mem f = some true ∧ ∀ g, g ∈ ev.cands → g ≠ f → ev.mem g = some false

/-- Soundness: a confirmed assignment is the true one in every world consistent with
the evidence and A1. -/
theorem confirmed_is_entailed {F : Type} (ev : Evidence F) (f : F) (w : World F)
    (hc : Confirms ev f) (hw : Consistent ev w) (ha : A1 ev w) : w.actual = f := by
  apply Classical.byContradiction
  intro hne
  have habs : ev.mem w.actual = some false := hc.2.2 w.actual ha.1 hne
  have := hw w.actual false habs
  rw [ha.2] at this
  contradiction

/-- Functionality: one snapshot confirms at most one file per label. -/
theorem at_most_one_confirmed {F : Type} (ev : Evidence F) (f g : F)
    (hf : Confirms ev f) (hg : Confirms ev g) : f = g := by
  apply Classical.byContradiction
  intro hne
  have h1 : ev.mem g = some false := hf.2.2 g hg.1 (fun e => hne e.symm)
  rw [hg.2.1] at h1
  contradiction

/-- Necessity: if two different candidates are both not excluded, the evidence allows a
world for each, so no rule that is sound may confirm either. -/
theorem two_open_candidates_not_entailed {F : Type} [DecidableEq F] (ev : Evidence F)
    (f g : F) (hfg : f ≠ g) (hf : f ∈ ev.cands) (hg : g ∈ ev.cands)
    (hf' : ev.mem f ≠ some false) (hg' : ev.mem g ≠ some false) :
    ∃ w1 w2 : World F, Consistent ev w1 ∧ A1 ev w1 ∧ w1.actual = f ∧
                       Consistent ev w2 ∧ A1 ev w2 ∧ w2.actual = g ∧
                       w1.actual ≠ w2.actual := by
  let mk : F → World F := fun t =>
    { member := fun x => match ev.mem x with
        | some b => b
        | none => decide (x = t),
      actual := t }
  have cons : ∀ t, Consistent ev (mk t) := by
    intro t x b hx
    simp [mk, hx]
  have a1 : ∀ t, t ∈ ev.cands → ev.mem t ≠ some false → A1 ev (mk t) := by
    intro t ht hnf
    refine ⟨ht, ?_⟩
    simp only [mk]
    cases hm : ev.mem t with
    | none => simp
    | some b =>
      cases b with
      | false => exact absurd hm hnf
      | true => rfl
  exact ⟨mk f, mk g, cons f, a1 f hf hf', rfl, cons g, a1 g hg hg', rfl, hfg⟩

/-- Set confirmation: every file in the set `T` has a positive witness, every other
candidate is verified absent, `T` has at least two files, and one scoped plan occurrence
lists exactly `T`. Without such an occurrence the survivors are `ambiguous`. -/
def ConfirmsSet {F : Type} (ev : Evidence F) (T : List F) : Prop :=
  (∀ f, f ∈ T → f ∈ ev.cands ∧ ev.mem f = some true) ∧
  (∀ g, g ∈ ev.cands → g ∉ T → ev.mem g = some false) ∧
  2 ≤ T.length ∧
  (∃ o, o ∈ ev.occs ∧ ∀ f, f ∈ o ↔ f ∈ T)

/-- Soundness of set confirmation: in every world consistent with the evidence and A1,
the label refers to some file in the confirmed set. (Which one is not determined; the
comparison must separately check that the set's schedules are equal.) -/
theorem confirmed_set_contains_actual {F : Type} (ev : Evidence F) (T : List F)
    (w : World F) (hc : ConfirmsSet ev T) (hw : Consistent ev w) (ha : A1 ev w) :
    w.actual ∈ T := by
  apply Classical.byContradiction
  intro hn
  have habs : ev.mem w.actual = some false := hc.2.1 w.actual ha.1 hn
  have := hw w.actual false habs
  rw [ha.2] at this
  contradiction

/-- Two qualifying file sets for the same evidence have the same member files.
Several documentary occurrences can still link that file set. -/
theorem confirmed_sets_same_members {F : Type} (ev : Evidence F) (S T : List F)
    (hs : ConfirmsSet ev S) (ht : ConfirmsSet ev T) (f : F) :
    f ∈ S ↔ f ∈ T := by
  constructor
  · intro h
    apply Classical.byContradiction
    intro hn
    have positive := (hs.1 f h).2
    have negative := ht.2.1 f (hs.1 f h).1 hn
    rw [positive] at negative
    contradiction
  · intro h
    apply Classical.byContradiction
    intro hn
    have positive := (ht.1 f h).2
    have negative := hs.2.1 f (ht.1 f h).1 hn
    rw [positive] at negative
    contradiction

/-- An unknown candidate prevents both forms of membership confirmation,
even if an occurrence co-lists that file with the other survivors. -/
theorem unknown_blocks_confirmation {F : Type} (ev : Evidence F) (unknown : F)
    (hc : unknown ∈ ev.cands) (hu : ev.mem unknown = none) :
    (∀ f, ¬ Confirms ev f) ∧ (∀ T, ¬ ConfirmsSet ev T) := by
  classical
  constructor
  · intro f hf
    by_cases h : unknown = f
    · subst f
      have positive := hf.2.1
      simp [hu] at positive
    · have excluded := hf.2.2 unknown hc h
      simp [hu] at excluded
  · intro T ht
    by_cases h : unknown ∈ T
    · have positive := (ht.1 unknown h).2
      simp [hu] at positive
    · have excluded := ht.2.1 unknown hc h
      simp [hu] at excluded

/-- Under A1 and consistent evidence, a sole survivor is the actual file whatever its
membership evidence. So entailment comes from A1 and the exclusions, not the witness. -/
theorem sole_survivor_entailed {F : Type} (ev : Evidence F) (f : F) (w : World F)
    (hrest : ∀ g, g ∈ ev.cands → g ≠ f → ev.mem g = some false)
    (hw : Consistent ev w) (ha : A1 ev w) : w.actual = f := by
  apply Classical.byContradiction
  intro hne
  have := hw w.actual false (hrest w.actual ha.1 hne)
  rw [ha.2] at this
  contradiction

/-- What the positive witness adds: a confirmed file is a member in every world consistent
with the evidence, so A1's membership claim for it comes from evidence, not assumption. -/
theorem confirmed_has_member_witness {F : Type} (ev : Evidence F) (f : F) (w : World F)
    (hc : Confirms ev f) (hw : Consistent ev w) : f ∈ ev.cands ∧ w.member f = true :=
  ⟨hc.1, hw f true hc.2.1⟩

/-- A comparison established for every admitted file/group possibility applies
to the actual group, conditional on its admission. -/
theorem uniform_claim_holds {G : Type} (admitted : G → Prop) (claim : G → Prop)
    (actual : G) (actual_admitted : admitted actual)
    (each : ∀ group, admitted group → claim group) : claim actual :=
  each actual actual_admitted

/-- If every candidate is verified absent, no world satisfies A1: the evidence falsifies
A1 for this label (status `all_excluded`), or the candidate list is incomplete. -/
theorem all_excluded_falsifies_A1 {F : Type} (ev : Evidence F)
    (hall : ∀ g, g ∈ ev.cands → ev.mem g = some false) (w : World F)
    (hw : Consistent ev w) : ¬ A1 ev w := by
  intro ha
  have := hw w.actual false (hall w.actual ha.1)
  rw [ha.2] at this
  contradiction

/-- With no candidates, A1 cannot hold either (status `no_candidates`). -/
theorem no_candidates_falsifies_A1 {F : Type} (ev : Evidence F) (hnil : ev.cands = [])
    (w : World F) : ¬ A1 ev w := by
  intro ha
  have := ha.1
  rw [hnil] at this
  contradiction

end ScheduleWorld
