"""Export the LPIPS v0.1 SqueezeNet feature layers and calibrated weights.

Pass the official torchvision squeezenet1_1-b8a52dc0.pth and the LPIPS
lpips/weights/v0.1/squeeze.pth as arguments. Requires torch, numpy and onnx.
"""
import json
import sys
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import TensorProto, helper, numpy_helper
from torch import nn


class Fire(nn.Module):
    def __init__(self, inputs, squeeze, expand):
        super().__init__()
        self.squeeze = nn.Conv2d(inputs, squeeze, 1)
        self.expand1x1 = nn.Conv2d(squeeze, expand, 1)
        self.expand3x3 = nn.Conv2d(squeeze, expand, 3, padding=1)

    def forward(self, inputs):
        squeeze = torch.relu(self.squeeze(inputs))
        return torch.cat((torch.relu(self.expand1x1(squeeze)), torch.relu(self.expand3x3(squeeze))), dim=1)


class SqueezeFeatures(nn.Module):
    def __init__(self):
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(3, 64, 3, stride=2), nn.ReLU(),
            nn.MaxPool2d(3, stride=2, ceil_mode=True),
            Fire(64, 16, 64), Fire(128, 16, 64),
            nn.MaxPool2d(3, stride=2, ceil_mode=True),
            Fire(128, 32, 128), Fire(256, 32, 128),
            nn.MaxPool2d(3, stride=2, ceil_mode=True),
            Fire(256, 48, 192), Fire(384, 48, 192),
            Fire(384, 64, 256), Fire(512, 64, 256),
        )

    def forward(self, inputs):
        selected = []
        for index, layer in enumerate(self.features):
            inputs = layer(inputs)
            if index in (1, 4, 7, 9, 10, 11, 12):
                selected.append(inputs)
        return tuple(selected)


def compress_initializers(model):
    """Use float16 storage while retaining float32 inference operations."""
    graph = model.graph
    nodes = []
    for weight in graph.initializer:
        floats = numpy_helper.to_array(weight)
        if floats.dtype != np.float32:
            continue
        name = weight.name
        packed = numpy_helper.from_array(floats.astype(np.float16), name + '_fp16')
        weight.CopyFrom(packed)
        nodes.append(helper.make_node('Cast', [packed.name], [name], to=TensorProto.FLOAT))
    for node in reversed(nodes):
        graph.node.insert(0, node)


def main():
    backbone = torch.load(sys.argv[1], map_location='cpu', weights_only=True)
    calibrated = torch.load(sys.argv[2], map_location='cpu', weights_only=True)
    model = SqueezeFeatures().eval()
    model.load_state_dict({key: value for key, value in backbone.items() if key.startswith('features.')})
    root = Path(__file__).resolve().parents[1] / 'dist/research/assets'
    destination = root / 'lpips-squeeze.onnx'
    with torch.inference_mode():
        torch.onnx.export(
            model, torch.zeros(2, 3, 96, 96), str(destination),
            input_names=['image'], output_names=[f'feature{i}' for i in range(7)],
            opset_version=17, dynamo=False,
        )
    exported = onnx.load(destination)
    compress_initializers(exported)
    onnx.checker.check_model(exported)
    onnx.save(exported, destination)
    calibration = [calibrated[f'lin{i}.model.1.weight'].flatten().tolist() for i in range(7)]
    (root / 'lpips-squeeze.json').write_text(json.dumps(calibration, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
