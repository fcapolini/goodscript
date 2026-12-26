import { closest, distance } from './mod';
console.log(distance('kitten', 'sitting'), distance('', 'abc'), closest('fast', ['slow', 'faster', 'fastest']));
const long = 'abcdefghij'.repeat(8), other = 'acbdefgxij'.repeat(7);
console.log(distance(long, other), distance(long, long), distance(other, 'q'));
