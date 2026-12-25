export const priorityRankMessage = 'Enter a whole priority number from 1 to 2,147,483,647, or leave it blank.';

export const rankValid = (value: string) => value === '' || (/^[1-9][0-9]*$/.test(value) && Number(value) <= 2147483647);
export const rankNumber = (value: string) => value === '' ? null : Number(value);
