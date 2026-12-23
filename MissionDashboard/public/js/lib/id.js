// crypto.randomUUID needs HTTPS, but phones may open the page over plain HTTP.
export const makeId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
