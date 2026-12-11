export const sampleSubmission=Object.freeze({
    problemId:1,
    problemTitle:"Two Sum",
    problemSlug:"two-sum",
    difficulty:"Easy",
    language:"Python",
    status:"Accepted",
    problemUrl:"https://leetcode.com/problems/two-sum/",
    isSample:true,
    code:`class Solution:
    def twoSum(self, nums: list[int], target: int) -> list[int]:
        seen = {}
        for index, number in enumerate(nums):
            match = target - number
            if match in seen:
                return [seen[match], index]
            seen[number] = index
        return []
`
});
