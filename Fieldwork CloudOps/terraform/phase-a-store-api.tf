# ─────────────────────────────────────────────────────────────────────────────
# Phase A – Store API ALB + Auto Scaling
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_security_group" "store_alb" {
  name        = "${var.project_name}-store-alb-sg"
  description = "Public HTTP access to Store API ALB"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name    = "${var.project_name}-store-alb-sg"
    Project = var.project_name
  }
}

resource "aws_security_group" "store_api_ec2" {
  name        = "${var.project_name}-store-api-ec2-sg"
  description = "Allow Store API traffic from ALB"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description     = "Store API from ALB"
    from_port       = 3100
    to_port         = 3100
    protocol        = "tcp"
    security_groups = [aws_security_group.store_alb.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name    = "${var.project_name}-store-api-ec2-sg"
    Project = var.project_name
  }
}

resource "aws_lb" "store_api" {
  name               = "${var.project_name}-store-api-alb"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.store_alb.id]
  subnets = [
    data.aws_subnets.public.ids[0],
    data.aws_subnets.public.ids[1],
  ]

  tags = {
    Project = var.project_name
  }
}

resource "aws_lb_target_group" "store_api" {
  name     = "${var.project_name}-store-api-tg"
  port     = 3100
  protocol = "HTTP"
  vpc_id   = data.aws_vpc.default.id

  health_check {
    enabled             = true
    path                = "/health"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    timeout             = 5
    interval            = 30
    matcher             = "200"
  }

  tags = {
    Project = var.project_name
  }
}

resource "aws_lb_listener" "store_api_http" {
  load_balancer_arn = aws_lb.store_api.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.store_api.arn
  }
}

resource "aws_lb_listener" "store_api_https" {
  count = var.store_api_certificate_arn == "" ? 0 : 1

  load_balancer_arn = aws_lb.store_api.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.store_api_certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.store_api.arn
  }
}

resource "aws_iam_role" "store_api_ec2" {
  name = "${var.project_name}-store-api-ec2-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })

  tags = {
    Project = var.project_name
  }
}

resource "aws_iam_role_policy_attachment" "store_api_ssm" {
  role       = aws_iam_role.store_api_ec2.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy_attachment" "store_api_cloudwatch" {
  role       = aws_iam_role.store_api_ec2.name
  policy_arn = "arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy"
}

resource "aws_iam_role_policy" "store_api_permissions" {
  name = "${var.project_name}-store-api-permissions"
  role = aws_iam_role.store_api_ec2.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["s3:GetObject", "s3:ListBucket"]
        Resource = [
          aws_s3_bucket.store_api_artifacts.arn,
          "${aws_s3_bucket.store_api_artifacts.arn}/*",
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = aws_secretsmanager_secret.store_db.arn
      }
    ]
  })
}

resource "aws_iam_instance_profile" "store_api" {
  name = "${var.project_name}-store-api-profile"
  role = aws_iam_role.store_api_ec2.name
}

resource "aws_s3_bucket" "store_api_artifacts" {
  bucket        = "${var.project_name}-store-api-artifacts-${random_id.bucket_suffix.hex}"
  force_destroy = true

  tags = {
    Project = var.project_name
  }
}

resource "aws_s3_bucket_public_access_block" "store_api_artifacts" {
  bucket = aws_s3_bucket.store_api_artifacts.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

data "archive_file" "store_api_zip" {
  type        = "zip"
  source_dir  = "${path.module}/../services/store-api"
  output_path = "${path.module}/.build/store-api.zip"
  excludes = [
    ".env",
    "node_modules",
    "test",
    ".git",
  ]
}

resource "aws_s3_object" "store_api_zip" {
  bucket = aws_s3_bucket.store_api_artifacts.id
  key    = "store-api.zip"
  source = data.archive_file.store_api_zip.output_path
  etag   = data.archive_file.store_api_zip.output_md5
}

resource "aws_launch_template" "store_api" {
  name_prefix   = "${var.project_name}-store-api-"
  image_id      = data.aws_ssm_parameter.al2023_ami.value
  instance_type = var.store_api_instance_type

  iam_instance_profile {
    name = aws_iam_instance_profile.store_api.name
  }

  vpc_security_group_ids = [aws_security_group.store_api_ec2.id]

  user_data = base64encode(templatefile("${path.module}/store-api-user-data.sh.tftpl", {
    artifact_bucket   = aws_s3_bucket.store_api_artifacts.id
    artifact_key      = aws_s3_object.store_api_zip.key
    db_secret_id      = aws_secretsmanager_secret.store_db.id
    db_endpoint       = aws_db_instance.store_private.address
    db_name           = "fieldwork_store"
    cognito_authority = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_vP8QkD0ry"
    cognito_client_id = "5oumcah9a3gtomb24unutar9d9"
    aws_region        = var.aws_region
  }))

  tag_specifications {
    resource_type = "instance"
    tags = {
      Name    = "${var.project_name}-store-api"
      Project = var.project_name
    }
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_autoscaling_group" "store_api" {
  name                      = "${var.project_name}-store-api-asg"
  desired_capacity          = var.store_api_desired_capacity
  min_size                  = var.store_api_min_size
  max_size                  = var.store_api_max_size
  vpc_zone_identifier       = [aws_subnet.store_private_a.id, aws_subnet.store_private_b.id]
  target_group_arns         = [aws_lb_target_group.store_api.arn]
  health_check_type         = "ELB"
  health_check_grace_period = 300

  launch_template {
    id      = aws_launch_template.store_api.id
    version = "$Latest"
  }

  tag {
    key                 = "Project"
    value               = var.project_name
    propagate_at_launch = true
  }

  lifecycle {
    create_before_destroy = true
  }
}
