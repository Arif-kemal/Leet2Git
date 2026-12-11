const palindrome={
    problemId:9,problemTitle:"Palindrome Number",problemSlug:"palindrome-number",difficulty:"Easy",
    problemUrl:"https://leetcode.com/problems/palindrome-number/",language:"Python",isSample:true
};

const initialFailure=Object.freeze({
    ...palindrome,submissionId:"sample-palindrome-01",submittedAt:"2025-01-01T12:00:00.000Z",status:"Wrong Answer",
    code:`class Solution:
    def isPalindrome(self, value: int) -> bool:
        return value >= 0
`
});
const newerAccepted=Object.freeze({
    ...palindrome,submissionId:"sample-palindrome-05",submittedAt:"2025-01-05T12:00:00.000Z",status:"Accepted",
    code:`class Solution:
    def isPalindrome(self, value: int) -> bool:
        if value < 0 or (value != 0 and value % 10 == 0):
            return False
        reversed_half = 0
        while value > reversed_half:
            reversed_half = reversed_half * 10 + value % 10
            value //= 10
        return value == reversed_half or value == reversed_half // 10
`
});

const samples=[
    {key:"wrong-answer",label:"1. Python · Wrong Answer",submission:initialFailure},
    {key:"runtime-error",label:"2. Python · Runtime Error",submission:{
        ...palindrome,submissionId:"sample-palindrome-02",submittedAt:"2025-01-02T12:00:00.000Z",status:"Runtime Error",
        code:`class Solution:
    def isPalindrome(self, value: int) -> bool:
        digits = str(value)
        return digits[0] == digits[len(digits)]
`
    }},
    {key:"accepted",label:"3. Python · Accepted",submission:{
        ...palindrome,submissionId:"sample-palindrome-03",submittedAt:"2025-01-03T12:00:00.000Z",status:"Accepted",
        code:`class Solution:
    def isPalindrome(self, value: int) -> bool:
        digits = str(value)
        return digits == digits[::-1]
`
    }},
    {key:"time-limit",label:"4. Python · Time Limit Exceeded",submission:{
        ...palindrome,submissionId:"sample-palindrome-04",submittedAt:"2025-01-04T12:00:00.000Z",status:"Time Limit Exceeded",
        code:`class Solution:
    def isPalindrome(self, value: int) -> bool:
        for candidate in range(value + 1):
            if candidate == value:
                digits = str(candidate)
                return digits == digits[::-1]
        return False
`
    }},
    {key:"newer-accepted",label:"5. Python · Newer Accepted",submission:newerAccepted},
    {key:"javascript",label:"6. JavaScript · Accepted",submission:{
        ...palindrome,language:"JavaScript",submissionId:"sample-palindrome-06",
        submittedAt:"2025-01-06T12:00:00.000Z",status:"Accepted",
        code:`function isPalindrome(value){
    const digits=String(value);
    return digits===Array.from(digits).reverse().join("");
}
`
    }},
    {key:"duplicate",label:"7. Python · Duplicate of sample 5",submission:newerAccepted},
    {key:"delayed",label:"8. Python · Older delayed Wrong Answer",submission:{
        ...initialFailure,submissionId:"sample-palindrome-delayed",submittedAt:"2024-12-31T12:00:00.000Z"
    }},
    {key:"same-tree",label:"9. Same Tree · JavaScript · Accepted",submission:{
        problemId:100,problemTitle:"Same Tree",problemSlug:"same-tree",difficulty:"Easy",
        problemUrl:"https://leetcode.com/problems/same-tree/",language:"JavaScript",status:"Accepted",isSample:true,
        submissionId:"sample-same-tree-01",submittedAt:"2025-02-01T12:00:00.000Z",
        code:`function isSameTree(first, second) {
    const pending = [[first, second]];
    while (pending.length) {
        const [left, right] = pending.pop();
        if (left === right) continue;
        if (!left || !right || left.val !== right.val) return false;
        pending.push([left.left, right.left], [left.right, right.right]);
    }
    return true;
}
`
    }},
    {key:"add-two-numbers",label:"10. Add Two Numbers · Python · Accepted",submission:{
        problemId:2,problemTitle:"Add Two Numbers",problemSlug:"add-two-numbers",difficulty:"Medium",
        problemUrl:"https://leetcode.com/problems/add-two-numbers/",language:"Python",status:"Accepted",isSample:true,
        submissionId:"sample-add-two-numbers-01",submittedAt:"2025-02-02T12:00:00.000Z",
        code:`class Solution:
    def addTwoNumbers(self, first, second):
        head = tail = ListNode(0)
        carry = 0
        while first or second or carry:
            total = carry
            if first:
                total += first.val
                first = first.next
            if second:
                total += second.val
                second = second.next
            carry, digit = divmod(total, 10)
            tail.next = ListNode(digit)
            tail = tail.next
        return head.next
`
    }},
    {key:"regular-expression-matching",label:"11. Regular Expression Matching · Python · Wrong Answer",submission:{
        problemId:10,problemTitle:"Regular Expression Matching",problemSlug:"regular-expression-matching",difficulty:"Hard",
        problemUrl:"https://leetcode.com/problems/regular-expression-matching/",language:"Python",status:"Wrong Answer",isSample:true,
        submissionId:"sample-regular-expression-matching-01",submittedAt:"2025-02-03T12:00:00.000Z",
        code:`class Solution:
    def isMatch(self, text: str, pattern: str) -> bool:
        return len(text) == len(pattern) and all(
            token == "." or token == character for character, token in zip(text, pattern)
        )
`
    }},
    {key:"c",label:"12. Palindrome Number · C · Accepted",submission:{
        ...palindrome,language:"C",submissionId:"sample-palindrome-c",submittedAt:"2025-02-04T12:00:00.000Z",status:"Accepted",
        code:`#include <stdbool.h>
#include <stdio.h>

bool isPalindrome(int value) {
    char digits[12];
    int length = snprintf(digits, sizeof digits, "%d", value);
    for (int left = 0; left < length / 2; left++) {
        if (digits[left] != digits[length - left - 1]) return false;
    }
    return true;
}
`
    }},
    {key:"cpp",label:"13. Palindrome Number · C++ · Accepted",submission:{
        ...palindrome,language:"C++",submissionId:"sample-palindrome-cpp",submittedAt:"2025-02-05T12:00:00.000Z",status:"Accepted",
        code:`#include <algorithm>
#include <string>

class Solution {
public:
    bool isPalindrome(int value) {
        const auto digits = std::to_string(value);
        return std::equal(digits.begin(), digits.begin() + digits.size() / 2, digits.rbegin());
    }
};
`
    }},
    {key:"java",label:"14. Palindrome Number · Java · Accepted",submission:{
        ...palindrome,language:"Java",submissionId:"sample-palindrome-java",submittedAt:"2025-02-06T12:00:00.000Z",status:"Accepted",
        code:`class Solution {
    public boolean isPalindrome(int value) {
        String digits = Integer.toString(value);
        return digits.equals(new StringBuilder(digits).reverse().toString());
    }
}
`
    }}
];

export const sampleOptions=samples.map(({key,label})=>({key,label}));

export function getSampleSubmission(key){
    return samples.find((sample)=>sample.key===key)?.submission;
}
