"""Smoke tests for CHT-1 context resizing. Run: python -m unittest discover -s cht-1/tests."""
import sys
import unittest
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "nano"))
from model import CHT1Config, CHT1Nano, resize_checkpoint_context


class ContextExpansionTests(unittest.TestCase):
    def test_resize_checkpoint_to_4096_and_load(self):
        old_config = CHT1Config(context_size=256)
        old_model = CHT1Nano(old_config)
        checkpoint = {
            "config": old_config.__dict__,
            "model": old_model.state_dict(),
            "steps": 0,
        }
        expanded = resize_checkpoint_context(checkpoint, 4096)
        self.assertEqual(expanded["config"]["context_size"], 4096)
        self.assertEqual(tuple(expanded["model"]["position_embedding.weight"].shape), (4096, 128))
        new_model = CHT1Nano(CHT1Config(**expanded["config"]))
        new_model.load_state_dict(expanded["model"])
        tokens = torch.randint(0, 259, (1, 257))
        logits, _ = new_model(tokens)
        self.assertEqual(tuple(logits.shape), (1, 257, 259))

    def test_context_limit_is_enforced(self):
        model = CHT1Nano(CHT1Config(context_size=256))
        with self.assertRaises(ValueError):
            model(torch.randint(0, 259, (1, 257)))


if __name__ == "__main__":
    unittest.main()
