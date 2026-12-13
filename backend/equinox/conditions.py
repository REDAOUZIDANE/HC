"""Diversity expressions of EQUINOX operations and three-valued evaluation.

Every operation carries a diversity condition (column 4 of the export). One alternative per
line (lines are OR-ed); each line starts with a vehicle family code:

    LINE   := FAMILY REST '*'
    REST   := '' | '.' EXPR | EXPR
    EXPR   := DISJ ( '<' EXPR )?          A<B/C    ==  A AND (B OR C)
    DISJ   := CONJ ( '/' CONJ )*          '/'  = OR  (lowest precedence)
    CONJ   := FACTOR ( '.'? FACTOR )*     '.'  = AND ; '(X)' = AND NOT X
    FACTOR := CODE | '(' DISJ ')'         parentheses = negation

    1PP2.DXD00/DXD05*          -> 1PP2 AND (DXD00 OR DXD05)
    1PP2(DOF35)*               -> 1PP2 AND NOT DOF35
    1PP2.DXD00(DXQAQ)/DXD05*   -> 1PP2 AND ((DXD00 AND NOT DXQAQ) OR DXD05)
    1PP2.DCX01<DVQ58/DVQ30*    -> 1PP2 AND DCX01 AND (DVQ58 OR DVQ30)

Expressions are normalised to DNF: a tuple of Term(family, literals).

Diversity codes 'D' + 2-char attribute + 2-char value (LCDV style, e.g. DXD05 = energy
'DXD' value '05') are treated as single-valued attributes: a vehicle has exactly one value
per attribute, so DXD05 true implies DXD00 / DXD04 false.
"""
from __future__ import annotations

import re
from functools import lru_cache
from typing import Iterable, NamedTuple, Optional

_TOKEN_RE = re.compile(r"[A-Z0-9_]+|[.()/<]")
_CODE_RE = re.compile(r"^[A-Z0-9_]+$")
_ATTR_RE = re.compile(r"^D[A-Z0-9]{2}[A-Z0-9]{2}$")
_FAMILY_RE = re.compile(r"^([0-9A-Z]+)")


class ConditionSyntaxError(ValueError):
    pass


class Term(NamedTuple):
    family: str
    lits: frozenset  # frozenset[tuple[str, bool]]


def attr_of(opt: str) -> Optional[str]:
    return opt[:3] if _ATTR_RE.match(opt) else None


# --------------------------------------------------------------------------- DNF algebra
def _consistent(conj: frozenset) -> bool:
    true_by_attr: dict = {}
    for opt, pos in conj:
        if pos and (opt, False) in conj:
            return False
        if pos:
            a = attr_of(opt)
            if a is not None:
                if a in true_by_attr and true_by_attr[a] != opt:
                    return False
                true_by_attr[a] = opt
    return True


def _dedupe(dnf: list) -> list:
    seen = set()
    out = []
    for c in dnf:
        if c not in seen:
            seen.add(c)
            out.append(c)
    return out


def _and(a: list, b: list) -> list:
    out = []
    for x in a:
        for y in b:
            m = x | y
            if _consistent(m):
                out.append(m)
    return _dedupe(out)


def _or(a: list, b: list) -> list:
    return _dedupe(list(a) + list(b))


def _not(a: list) -> list:
    res = [frozenset()]
    for conj in a:
        if not conj:  # NOT TRUE
            return []
        res = _and(res, [frozenset({(o, not p)}) for o, p in conj])
    return res


class _Parser:
    def __init__(self, tokens: list):
        self.t = tokens
        self.i = 0

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else None

    def take(self):
        tok = self.peek()
        self.i += 1
        return tok

    def expr(self) -> list:
        left = self.disj()
        if self.peek() == "<":
            self.take()
            return _and(left, self.expr())
        return left

    def disj(self) -> list:
        res = self.conj()
        while self.peek() == "/":
            self.take()
            res = _or(res, self.conj())
        return res

    def conj(self) -> list:
        res = [frozenset()]
        got = False
        while True:
            tok = self.peek()
            if tok == ".":
                self.take()
                continue
            if tok is None or tok in ("/", "<", ")"):
                break
            res = _and(res, self.factor())
            got = True
        if not got:
            raise ConditionSyntaxError("terme vide")
        return res

    def factor(self) -> list:
        tok = self.take()
        if tok == "(":
            inner = self.disj()
            if self.take() != ")":
                raise ConditionSyntaxError("parenthèse non fermée")
            return _not(inner)
        if tok is not None and _CODE_RE.match(tok):
            return [frozenset({(tok, True)})]
        raise ConditionSyntaxError(f"jeton inattendu: {tok!r}")


def split_lines(condition: str) -> list:
    """Normalised alternatives of a condition ('1PP2.DXD05', '1I4V', ...)."""
    out = []
    for raw in re.split(r"[\r\n]+", condition or ""):
        line = raw.strip().replace(" ", "")
        if not line:
            continue
        if line.endswith("*"):
            line = line[:-1]
        out.append(line)
    return out


def family_of_line(line: str) -> Optional[str]:
    m = _FAMILY_RE.match(line or "")
    return m.group(1) if m else None


def _parse_line(line: str) -> list:
    fam = family_of_line(line)
    if not fam:
        raise ConditionSyntaxError(f"famille absente: {line!r}")
    rest = line[len(fam):]
    if not rest:
        return [Term(fam, frozenset())]
    tokens = _TOKEN_RE.findall(rest)
    if "".join(tokens) != rest:
        raise ConditionSyntaxError(f"caractères inattendus: {line!r}")
    if tokens and tokens[0] == ".":
        tokens = tokens[1:]
    p = _Parser(tokens)
    dnf = p.expr()
    if p.peek() is not None:
        raise ConditionSyntaxError(f"fin d'expression inattendue: {line!r}")
    return [Term(fam, conj) for conj in dnf]


@lru_cache(maxsize=None)
def parse_condition_safe(condition: str) -> tuple:
    """Return (terms, error). On syntax error the line falls back to its family (conservative)."""
    terms = []
    error = None
    for line in split_lines(condition):
        try:
            terms.extend(_parse_line(line))
        except ConditionSyntaxError as exc:
            error = str(exc)
            fam = family_of_line(line)
            if fam:
                terms.append(Term(fam, frozenset()))
    return tuple(terms), error


def parse_condition(condition: str) -> tuple:
    return parse_condition_safe(condition)[0]


def families_of(condition: str) -> list:
    return sorted({f for f in (family_of_line(l) for l in split_lines(condition)) if f})


def options_of(terms: Iterable[Term]) -> set:
    return {o for t in terms for o, _ in t.lits}


def format_terms(terms: Iterable[Term]) -> str:
    parts = []
    for t in terms:
        lits = " ∧ ".join(("" if p else "¬") + o for o, p in sorted(t.lits))
        parts.append(f"{t.family}" + (f" ∧ {lits}" if lits else ""))
    return " ∨ ".join(parts) if parts else "∅"


# --------------------------------------------------------------------------- signatures
class Signature:
    """Partial knowledge about a vehicle type: possible families + known option values."""

    __slots__ = ("fams", "lits", "attr_true")

    def __init__(self, fams: Iterable[str], lits: Optional[dict] = None):
        self.fams = set(fams)
        self.lits: dict = {}
        self.attr_true: dict = {}
        for o, v in (lits or {}).items():
            self.set(o, bool(v))

    def lit(self, opt: str) -> Optional[bool]:
        v = self.lits.get(opt)
        if v is not None:
            return v
        a = attr_of(opt)
        if a is not None:
            t = self.attr_true.get(a)
            if t is not None and t != opt:
                return False
        return None

    def set(self, opt: str, val: bool) -> bool:
        cur = self.lit(opt)
        if cur is not None:
            return cur == val
        self.lits[opt] = val
        if val:
            a = attr_of(opt)
            if a is not None:
                self.attr_true[a] = opt
        return True

    @property
    def family(self) -> Optional[str]:
        return next(iter(self.fams)) if len(self.fams) == 1 else None

    def attribute(self, attr: str) -> Optional[str]:
        return self.attr_true.get(attr)

    def excluded(self, attr: str) -> list:
        return sorted(o for o, v in self.lits.items() if not v and attr_of(o) == attr)

    def to_json(self) -> dict:
        return {"fams": sorted(self.fams), "lits": dict(sorted(self.lits.items()))}


def eval_term(term: Term, sig: Signature) -> Optional[bool]:
    if term.family not in sig.fams:
        return False
    res: Optional[bool] = True if len(sig.fams) == 1 else None
    for opt, pos in term.lits:
        v = sig.lit(opt)
        if v is None:
            res = None
        elif v != pos:
            return False
    return res


def _eval_for_family(terms: Iterable[Term], sig: Signature, family: str) -> Optional[bool]:
    unknown = False
    for t in terms:
        if t.family != family:
            continue
        res: Optional[bool] = True
        for opt, pos in t.lits:
            v = sig.lit(opt)
            if v is None:
                res = None
            elif v != pos:
                res = False
                break
        if res is True:
            return True
        if res is None:
            unknown = True
    return None if unknown else False


def eval_terms(terms: Iterable[Term], sig: Signature) -> Optional[bool]:
    """Three-valued evaluation; the family variable is resolved by case analysis on its domain."""
    terms = tuple(terms)
    if not sig.fams:
        return False
    outcome = None
    for fam in sig.fams:
        r = _eval_for_family(terms, sig, fam)
        if r is None:
            return None
        if outcome is None:
            outcome = r
        elif outcome != r:
            return None
    return outcome


def infer_signature(constraints: list, families: Iterable[str], max_iter: int = 60) -> tuple:
    """Unit-propagation inference of a VT signature.

    constraints: list of (terms, required_bool) — required True when the operation is marked
    in the VT column, False otherwise.  Returns (Signature, n_conflicts).
    """
    sig = Signature(families)
    for _ in range(max_iter):
        changed = False
        for terms, req in constraints:
            val = eval_terms(terms, sig)
            if val is not None:
                continue
            if req:
                cands = [t for t in terms if eval_term(t, sig) is not False]
                if not cands:
                    continue
                fams = {t.family for t in cands} & sig.fams
                if fams and fams != sig.fams:
                    # one of the candidate alternatives must hold -> family among theirs
                    sig.fams = set(fams)
                    changed = True
                common = frozenset.intersection(*[t.lits for t in cands])
                for opt, pos in common:
                    if sig.lit(opt) is None:
                        sig.set(opt, pos)
                        changed = True
            else:
                for t in terms:
                    if eval_term(t, sig) is False:
                        continue
                    unknown = [(o, p) for o, p in t.lits if sig.lit(o) is None]
                    fam_known = sig.fams == {t.family}
                    if fam_known and len(unknown) == 1:
                        o, p = unknown[0]
                        sig.set(o, not p)
                        changed = True
                    elif not unknown and not fam_known and t.family in sig.fams and len(sig.fams) > 1:
                        sig.fams.discard(t.family)
                        changed = True
        if not changed:
            break
    conflicts = 0
    for terms, req in constraints:
        val = eval_terms(terms, sig)
        if val is not None and val != req:
            conflicts += 1
    return sig, conflicts
