import { comparablePassword, passwordMinLength } from "./password-rules";

/**
 * よく使われるパスワードの一覧（TECH-08）。外部サービスには照会せず、この一覧だけと照合する。
 * 12文字未満は文字数の条件で拒否されるため、12文字以上になるものだけを持つ。
 * 大文字・小文字と全角・半角の違いは照合時にそろえるため、小文字・半角で書く。
 */

/** そのまま照合する文字列（キーボードの並び、数字の並び、よく使われる語句）。 */
const phrases = `
123456789012 1234567890123 12345678901234 123456789012345 1234567890123456 12345678901234567890
012345678901 0123456789012 01234567890123456789 098765432109 987654321098 0987654321098 09876543210987654321
123456654321 123123123123 121212121212 112233445566 111222333444 123412341234 123451234512345 123456123456
123456789123 123456789123456789 1234567891011 147258369147 147258369258 159357159357 102030405060 100200300400
123321123321 135792468013 135791113151 246810121416 314159265358 3141592653589 31415926535897
1q2w3e4r5t6y 1q2w3e4r5t6y7u 1q2w3e4r5t6y7u8i 1q2w3e4r5t6y7u8i9o0p 1qaz2wsx3edc 1qaz2wsx3edc4rfv 1qazxsw23edc
zaq12wsxcde3 zaq1xsw2cde3 zaq12wsxzaq12wsx qazwsxedcrfv qazwsxedcrfvtgb qazwsx123456 qweasdzxc123 qwe123qwe123
qwertyuiop12 qwertyuiop[] qwertyuiop[]\\ qwertyuiop@[ qwertyuiopasdfghjkl qwertyuiopasdfghjklzxcvbnm qwertyqwerty
asdfghjkl123 asdfghjkl;:] asdfghjklzxcvbnm asdfasdfasdf zxcvbnmasdfghjkl zxcvbnm12345 zxcvbnm123456 poiuytrewq12
qwertyuiop1234567890 1234567890qwertyuiop 1234qwerasdf 1234qwerasdfzxcv qwerasdfzxcv q1w2e3r4t5y6 q1w2e3r4t5y6u7i8
a1b2c3d4e5f6 a1b2c3d4e5f6g7h8 abc123abc123 abcabcabcabc abcd1234abcd abcd1234efgh abcdefg12345 abcdefg123456 abcdefg1234567
abcdefghijkl abcdefghijklm abcdefghijklmn abcdefghijklmnop abcdefghijklmnopqrstuvwxyz abcdefgh1234 abcdefgh12345678 1234abcd1234 1234567890ab
1234567890abc 1234567890abcdef 0123456789abcdef aabbccddeeff aaabbbcccddd 111122223333 11112222333344445555
passwordpassword password1password passwordpassword1 mypassword12 mypassword123 mypassword1234 newpassword1 newpassword12 newpassword123
thisismypassword thisisapassword thisisasecret changemeplease changemenow1 changethispassword enterpassword nopassword12 defaultpassword
passphrase12 correcthorsebatterystaple correct-horse-battery-staple iloveyou1234 iloveyoubaby iloveyouforever iloveyousomuch
letmeinplease letmeinletmein openthedoor1 opensesame12 trustno1trustno1 youwillneverguess whateverwhatever whatever1234
administrator administrator1 administrator123 adminadminadmin adminpassword adminadmin12 adminadmin123 rootpassword rootrootroot
useruseruser testtesttest testpassword testtest1234 test12345678 test123456789 guestguestguest guestpassword samplepassword demopassword
helloworld12 helloworld123 hello1234567 hellohellohello welcomewelcome welcomehome1 sunshine1234 princess1234 football1234 baseball1234 basketball12
superman1234 batmanbatman dragondragon pokemonpokemon pokemon12345 doraemon1234 minecraft123 minecraft1234 playstation1 nintendo1234 starwars1234 onepiece1234
sakurasakura sakura123456 himawari1234 arigatou1234 konnichiwa12 konnichiwa123 ohayougozaimasu yoroshiku123 yoroshiku1234 aishiteruyo1 daisukidaisuki
nihonnihonnihon japanjapanjapan tokyo1234567 saitama12345 saitama123456 saitamasaitama omiya1234567 gakkou123456 sensei123456 gakusei12345
pasuwaado123 himitsu12345 himitsuhimitsu password-1234 p@ssw0rd1234 p@ssw0rd12345 p@ssw0rd123456 p@ssword1234 p@$$w0rd1234 pa$$word1234 pa$$w0rd1234
afterschoolproject after-school-project afterschool1 afterschool12 afterschool123 schoolproject schoolproject1
studentstudent student12345 student123456 teacher12345 teacher123456 graduation12 graduation123 graduation2026 graduation2027
googlegoogle google123456 facebook1234 instagram123 twitter12345 youtube12345 amazon123456 microsoft123 windows12345 computer1234 internet1234
`.trim().split("\n").flatMap((line) => line.trim().split(" "));

/** 空白を含む語句。 */
const spacedPhrases = ["correct horse battery staple", "after school project", "this is my password", "password password"];

/** よく使われる語。後ろに `suffixes` を付けた形と照合する。 */
const words = [
  "password", "passw0rd", "p@ssword", "p@ssw0rd", "pa$$word", "pass", "passwd", "pswd", "secret", "himitsu",
  "qwerty", "qwertyuiop", "asdfgh", "asdfghjkl", "zxcvbn", "zxcvbnm", "abc", "abcd", "abcdef", "abcdefgh",
  "admin", "administrator", "root", "user", "test", "guest", "demo", "login", "welcome", "letmein", "changeme", "iloveyou",
  "hello", "sunshine", "princess", "dragon", "monkey", "football", "baseball", "soccer", "superman", "pokemon", "doraemon",
  "school", "afterschool", "student", "teacher", "gakkou", "gakusei", "sensei", "sotsugyo", "graduation", "saitama", "tokyo", "japan", "nihon", "sakura",
];

const digits = ["1", "12", "123", "1234", "12345", "123456", "1234567", "12345678", "123456789", "1234567890"];
const years = Array.from({ length: 41 }, (_, index) => String(1990 + index));
const suffixes = [...digits, ...years, "0000", "1111", "111111", "000000"]
  .flatMap((suffix) => [suffix, suffix + "!", "!" + suffix, "@" + suffix, "_" + suffix, "-" + suffix]);

/** 同じ文字だけの並び（「111111111111」など）は、長さによらず拒否する。 */
const repeated = /^(.)\1*$/u;

const listed = new Set([
  ...phrases, ...spacedPhrases,
  ...words.flatMap((word) => suffixes.map((suffix) => word + suffix)),
].filter((value) => value.length >= passwordMinLength));

export function isCommonPassword(password: string): boolean {
  const value = comparablePassword(password);
  return listed.has(value) || repeated.test(value);
}
