declare module '@shell-assets' {
  const sources: Record<string, string>
  export default sources
}

declare module '@editor-icons' {
  const lookup: {
    skills: Record<string, string>
    equipment: Record<string, string>
    portraits: Record<string, {
      images: Record<string, string>
      classes: Record<string, { image: string; ascendancies: Record<string, string> }>
    }>
  }
  export default lookup
}
