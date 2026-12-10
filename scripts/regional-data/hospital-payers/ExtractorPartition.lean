import Std

/-! The mathematical extractor contract. It covers occurrence identity and counts. -/

namespace ExtractorPartition

variable {Id Reason : Type}

/-- `none` emits this occurrence. `some reason` sets it aside with a reason. -/
def emittedIds (inputs : List Id) (decision : Id → Option Reason) : List Id :=
  inputs.filter fun id => (decision id).isNone

def asideIds (inputs : List Id) (decision : Id → Option Reason) : List Id :=
  inputs.filter fun id => (decision id).isSome

theorem completeAndDisjoint (inputs : List Id) (decision : Id → Option Reason) (id : Id) :
    (id ∈ inputs ↔ id ∈ emittedIds inputs decision ∨ id ∈ asideIds inputs decision) ∧
    ¬ (id ∈ emittedIds inputs decision ∧ id ∈ asideIds inputs decision) := by
  cases selected : decision id <;> simp [emittedIds, asideIds, selected]

theorem asideHasReason (inputs : List Id) (decision : Id → Option Reason) (id : Id) :
    id ∈ asideIds inputs decision ↔ id ∈ inputs ∧ ∃ reason, decision id = some reason := by
  cases selected : decision id <;> simp [asideIds, selected]

theorem conservedCount (inputs : List Id) (decision : Id → Option Reason) :
    inputs.length = (emittedIds inputs decision).length + (asideIds inputs decision).length := by
  induction inputs with
  | nil => rfl
  | cons id rest ih =>
    cases selected : decision id <;>
      simp [emittedIds, asideIds, selected] at * <;> omega

theorem conservedOccurrenceCount [BEq Id] (inputs : List Id) (decision : Id → Option Reason)
    (id : Id) :
    inputs.count id = (emittedIds inputs decision).count id + (asideIds inputs decision).count id := by
  induction inputs with
  | nil => rfl
  | cons head tail ih =>
    cases selected : decision head <;>
      simp [emittedIds, asideIds, selected, List.count_cons] at * <;> omega

end ExtractorPartition
