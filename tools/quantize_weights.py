"""Cuantización solo de pesos (int8 por canal) para modelos ONNX.

Reemplaza cada inicializador grande (>= 4096 valores, float32) que alimenta la entrada de pesos de un
MatMul, Conv o Gemm por: tensor int8 + escala por canal + nodo DequantizeLinear. El archivo queda ~4 veces
más chico y, cargado en ONNX Runtime con la opción de sesión `session.disable_quant_qdq = "1"`, los pesos se
expanden a float una sola vez al crear la sesión, así que la velocidad es la del modelo float original.

Así se generó vision/depth-anything-v2-small-q8.onnx (99 MB → 27 MB, correlación 0.99995 con el original):

    python tools/quantize_weights.py depth_anything_v2_vits_dynamic.onnx vision/depth-anything-v2-small-q8.onnx

Requiere: pip install onnx numpy
"""
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper


def quantize(src: str, dst: str) -> int:
    m = onnx.load(src)
    g = m.graph
    users = {}
    for n in g.node:
        for k, name in enumerate(n.input):
            users.setdefault(name, []).append((n, k))
    new_inits, new_nodes, done = [], [], 0
    for init in list(g.initializer):
        us = users.get(init.name, [])
        if not us or not all(n.op_type in ("MatMul", "Conv", "Gemm") and k == 1 for n, k in us):
            continue
        w = numpy_helper.to_array(init)
        if w.dtype != np.float32 or w.size < 4096:
            continue
        first = us[0][0]
        if first.op_type == "Conv":
            axis = 0  # canales de salida
        elif first.op_type == "Gemm" and any(a.name == "transB" and a.i for a in first.attribute):
            axis = 0
        else:
            axis = w.ndim - 1  # MatMul: [K, N] → por columna
        red = tuple(i for i in range(w.ndim) if i != axis)
        s = np.abs(w).max(axis=red) / 127.0
        s[s == 0] = 1e-8
        shape = [1] * w.ndim
        shape[axis] = -1
        q = np.clip(np.round(w / s.reshape(shape)), -127, 127).astype(np.int8)
        qn, sn, zn = init.name + "_q", init.name + "_s", init.name + "_z"
        new_inits += [numpy_helper.from_array(q, qn), numpy_helper.from_array(s.astype(np.float32), sn),
                      numpy_helper.from_array(np.zeros(s.shape, np.int8), zn)]
        new_nodes.append(helper.make_node("DequantizeLinear", [qn, sn, zn], [init.name], axis=axis, name=init.name + "_dq"))
        g.initializer.remove(init)
        done += 1
    g.initializer.extend(new_inits)
    nodes = list(g.node)
    del g.node[:]
    g.node.extend(new_nodes + nodes)  # los DequantizeLinear van primero para mantener el orden topológico
    onnx.save(m, dst)
    return done


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("uso: python tools/quantize_weights.py entrada.onnx salida.onnx")
    print("pesos cuantizados:", quantize(sys.argv[1], sys.argv[2]))
