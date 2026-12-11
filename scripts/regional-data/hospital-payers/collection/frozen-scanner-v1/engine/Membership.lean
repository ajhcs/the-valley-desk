/- A capture is one dated byte sequence served at a file URL.
   Membership in a provider group does not assert use for any rate. -/
namespace Membership
variable {C G : Type}

/-- An exclusion has at least one applicable capture. Every applicable
    capture must be trustworthy for absence and have no readable hit. -/
def Exclude (valid complete hit : C → Prop) : Prop :=
  (∃ c, valid c) ∧ (∀ c, valid c → complete c ∧ ¬ hit c)

theorem unknown_blocks {v complete hit : C → Prop} {c : C}
    (time : v c) (uncertain : ¬ complete c) : ¬ Exclude v complete hit :=
  fun h => uncertain (h.2 c time).1

theorem no_capture_blocks {v complete hit : C → Prop}
    (none : ¬ ∃ c, v c) : ¬ Exclude v complete hit :=
  fun h => none h.1

/-- A1 and A1d imply some valid capture of the actual file contains a
    billing ID. The scanner must detect every such ID on complete captures. -/
theorem actual_survives {v complete hit bills : C → Prop}
    (actual : ∃ c, v c ∧ bills c)
    (detect : ∀ c, complete c → bills c → hit c) : ¬ Exclude v complete hit := by
  obtain ⟨c, hv, hb⟩ := actual
  intro h
  exact (h.2 c hv).2 (detect c (h.2 c hv).1 hb)

/-- The relaxed sensitivity can only add exclusions. -/
theorem relaxed_superset {v full permissive hit : C → Prop}
    (relax : ∀ c, full c → permissive c)
    (e : Exclude v full hit) : Exclude v permissive hit :=
  ⟨e.1, fun c hv => ⟨relax c (e.2 c hv).1, (e.2 c hv).2⟩⟩

/-- Even when every readable value misses, a damaged value can mask a hit.
    Both worlds give the same observed evidence on the one capture. -/
theorem relaxation_needs_assumption :
    Exclude (fun _ : Unit => True) (fun _ => True) (fun _ => False) ∧
    (∃ c : Unit, (fun _ => True) c ∧ (fun _ => True) c) ∧
    ¬ Exclude (fun _ : Unit => True) (fun _ => False) (fun _ => False) :=
  ⟨⟨⟨(), trivial⟩, fun _ _ => ⟨trivial, id⟩⟩, ⟨(), trivial, trivial⟩,
    unknown_blocks (c := ()) trivial id⟩

/-- A correctly decoded pair in one group persists under additional groups. -/
theorem pair_monotone {seen all ein npi : G → Prop}
    (subset : ∀ g, seen g → all g)
    (found : ∃ g, seen g ∧ ein g ∧ npi g) :
    ∃ g, all g ∧ ein g ∧ npi g := by
  obtain ⟨g, hs, both⟩ := found
  exact ⟨g, subset g hs, both⟩

theorem separate_hits_do_not_prove_pair :
    (∃ g : Bool, g = true) ∧ (∃ g : Bool, g = false) ∧
    ¬ (∃ g : Bool, g = true ∧ g = false) := by decide

/-- Excluding collected files says nothing about an uncollected file. -/
theorem bottom_survives {F : Type} (drop : F → Prop) :
    ¬ ∃ f, (none : Option F) = some f ∧ drop f := by
  rintro ⟨_, h, _⟩
  cases h

/-- If two admissible worlds give identical observable rates, network
    evidence, dates and files but disagree about any one component,
    no deterministic function of those observations identifies it. -/
theorem unidentified {World Evidence Answer : Type} (obs : World → Evidence)
    (truth : World → Answer) {a b : World} (same : obs a = obs b)
    (different : truth a ≠ truth b) :
    ¬ ∃ identify : Evidence → Answer, ∀ w, identify (obs w) = truth w := by
  rintro ⟨identify, exactAt⟩
  exact different ((exactAt a).symm.trans ((congrArg identify same).trans (exactAt b)))

/-- An unknown damaged entry admits a completion with a hidden hit even
    if every readable entry is a miss. -/
theorem hidden_hit_possible (readable : G → Prop) (damaged : G)
    (notRead : ¬ readable damaged) :
    ∃ first second : G → Prop, (∀ x, readable x → (first x ↔ second x)) ∧
      (¬ ∃ x, first x) ∧ (∃ x, second x) := by
  refine ⟨fun _ => False, fun x => x = damaged, ?_, ?_, damaged, rfl⟩
  · intro x hx
    exact ⟨False.elim, fun eq => notRead (eq ▸ hx)⟩
  · rintro ⟨_, absurd⟩
    exact absurd

end Membership
