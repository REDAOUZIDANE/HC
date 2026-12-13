from equinox.conditions import Signature, eval_terms, infer_signature, parse_condition_safe


def terms(text):
    t, err = parse_condition_safe(text)
    assert err is None, err
    return t


def sig(fams, **lits):
    return Signature(fams, lits)


def test_family_only():
    t = terms("1PP2*")
    assert eval_terms(t, sig(["1PP2"])) is True
    assert eval_terms(t, sig(["1I4V"])) is False


def test_or_precedence_and_family_scope():
    t = terms("1PP2.DXD00/DXD05*")
    assert eval_terms(t, sig(["1PP2"], DXD05=True)) is True
    assert eval_terms(t, sig(["1PP2"], DXD04=True)) is False     # exclusive attribute value
    assert eval_terms(t, sig(["1I4V"], DXD05=True)) is False     # family applies to every alternative


def test_negation_binds_to_term():
    t = terms("1PP2.DXD00(DXQAQ)/DXD05*")
    assert eval_terms(t, sig(["1PP2"], DXD00=True, DXQAQ=True)) is False
    assert eval_terms(t, sig(["1PP2"], DXD00=True, DXQAQ=False)) is True
    assert eval_terms(t, sig(["1PP2"], DXD05=True, DXQAQ=True)) is True


def test_less_than_distributes():
    t = terms("1PP2.DCX01<DVQ58/DVQ30*")
    assert eval_terms(t, sig(["1PP2"], DCX01=True, DVQ30=True)) is True
    assert eval_terms(t, sig(["1PP2"], DCX02=True, DVQ30=True)) is False


def test_multiline_alternatives_and_unknown():
    t = terms("1I4V.DXD04*\n1I4T.DXD04*")
    assert eval_terms(t, sig(["1I4V", "1I4T"], DXD04=True)) is True
    assert eval_terms(t, sig(["1I4V", "1I4T"])) is None


def test_inference_family_and_options():
    marked = [(terms("1PP2*"), True), (terms("1PP2.DXD05*"), True), (terms("1PP2.DCX02*"), False),
              (terms("1I4V*\n1I4T*"), False)]
    s, conflicts = infer_signature(marked, ["1PP2", "1I4V", "1I4T"])
    assert conflicts == 0
    assert s.fams == {"1PP2"}
    assert s.lit("DXD05") is True and s.lit("DXD00") is False
    assert s.lit("DCX02") is False
