import unittest

from search import binary_search


class EdgeCases(unittest.TestCase):
    def test_single_found(self):
        self.assertEqual(binary_search([7], 7), 0)

    def test_single_missing(self):
        self.assertEqual(binary_search([7], 3), -1)

    def test_below_everything(self):
        self.assertEqual(binary_search([4, 9, 15], 1), -1)

    def test_above_everything(self):
        self.assertEqual(binary_search([4, 9, 15], 99), -1)

    def test_negatives(self):
        self.assertEqual(binary_search([-9, -4, 0, 3], -4), 1)

    def test_duplicates(self):
        self.assertIn(binary_search([1, 2, 2, 2, 3], 2), (1, 2, 3))

    def test_large(self):
        nums = list(range(0, 30000, 3))
        self.assertEqual(binary_search(nums, 29997), 9999)
        self.assertEqual(binary_search(nums, 29998), -1)
