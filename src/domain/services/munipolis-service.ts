export interface MunipolisPost {
  title: string;
  content: string;
  date: Date | null;
  url: string;
  guid: string;
}

export interface MunipolisService {
  fetchPosts(slug: string, since?: Date): Promise<MunipolisPost[]>;
  validateSlug(slug: string): Promise<boolean>;
}
