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
    }}
];

export const sampleOptions=samples.map(({key,label})=>({key,label}));

export function getSampleSubmission(key){
    return samples.find((sample)=>sample.key===key)?.submission;
}
