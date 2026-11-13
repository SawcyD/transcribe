import unittest

from search import binary_search

NUMS = [2, 5, 8, 12, 16, 23, 38]


class BinarySearch(unittest.TestCase):
    def test_empty_list(self):
        self.assertEqual(binary_search([], 5), -1, "an empty list has nothing to find, so expected -1")

    def test_found_middle(self):
        self.assertEqual(binary_search(NUMS, 12), 3, "12 is in the middle, so expected index 3")

    def test_found_first(self):
        self.assertEqual(binary_search(NUMS, 2), 0, "2 is the first item, so expected index 0")

    def test_found_last(self):
        self.assertEqual(binary_search(NUMS, 38), 6, "38 is the last item, so expected index 6")

    def test_target_absent(self):
        self.assertEqual(binary_search([1, 3, 5, 7], 4), -1, "expected -1 when target is absent")
