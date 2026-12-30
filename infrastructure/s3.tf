resource "aws_s3_bucket" "hosej-rally-bucket" {
  bucket = "hosej-rally-bucket"

  tags = {
    Name        = "hosej-rally-bucket-images"
    Enviroment  = "prod"
  }
}

resource "aws_s3_bucket_cors_configuration" "hosej_rally_bucket_cors" {
  bucket = aws_s3_bucket.hosej-rally-bucket.id

  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["GET", "POST"]
    # The web app runs on both. Phones don't need this, it's only for browsers.
    allowed_origins = ["https://www.hosej.app", "https://hosej.vercel.app"]
    expose_headers  = []
  }
}

# Photos are only ever opened with a signed link.
resource "aws_s3_bucket_public_access_block" "hosej_rally_bucket" {
  bucket = aws_s3_bucket.hosej-rally-bucket.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
